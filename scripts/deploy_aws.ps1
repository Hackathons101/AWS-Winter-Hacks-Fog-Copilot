<#
.SYNOPSIS
  Phase 0 AWS Deployment Script (User-Controlled):
  1. Verifies AWS CLI authentication
  2. Ensures S3 bucket 'fog-copilot-bucket1' has CORS + public-read for models/*
  3. Checks/uploads models/yolo11n_320.onnx to S3 (pass -UploadModel to force re-upload)
  4. Creates Amplify Gen 3 app 'fog-copilot' if needed and sets VITE_MODEL_URL
  5. Runs local 'pnpm build' check
  6. Deploys the PWA to AWS Amplify Gen 3 (preview environment, HTTPS)
#>

param(
  [string]$Region = "ap-south-1",
  [string]$AppName = "fog-copilot",
  [string]$BucketName = "fog-copilot-bucket1",
  [string]$ModelKey = "models/yolo11n_320.onnx",
  [string]$LocalModelFile = "app/public/models/yolo11n_320.onnx",
  [switch]$UploadModel,
  [switch]$SkipS3Config,
  [string]$RoadApiUrl = ""
)

$ErrorActionPreference = "Stop"

Write-Host "1. Checking AWS identity..." -ForegroundColor Cyan
$AccountId = (aws sts get-caller-identity --query "Account" --output text)
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($AccountId)) {
  Write-Error "Not authenticated to AWS. Run 'aws login' in PowerShell first."
}
Write-Host "   AWS Account: $AccountId | Region: $Region"

Write-Host "2. Checking S3 bucket '$BucketName'..." -ForegroundColor Cyan
$prevErrorAction = $ErrorActionPreference
$ErrorActionPreference = "Continue"
aws s3api head-bucket --bucket $BucketName 2>$null | Out-Null
$bucketExists = ($LASTEXITCODE -eq 0)
$ErrorActionPreference = $prevErrorAction

if (-not $bucketExists) {
  Write-Host "   Creating S3 bucket '$BucketName'..." -ForegroundColor Yellow
  if ($Region -eq "us-east-1") {
    aws s3api create-bucket --bucket $BucketName --region $Region
  } else {
    aws s3api create-bucket --bucket $BucketName --region $Region --create-bucket-configuration LocationConstraint=$Region
  }
}

if (-not $SkipS3Config) {
  Write-Host "3. Ensuring S3 public-read for /models/* and CORS..." -ForegroundColor Cyan
  aws s3api put-public-access-block `
    --bucket $BucketName `
    --public-access-block-configuration "BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=false,RestrictPublicBuckets=false"

  $policyJson = @{
    Version = "2012-10-17"
    Statement = @(
      @{
        Sid = "PublicReadModels"
        Effect = "Allow"
        Principal = "*"
        Action = "s3:GetObject"
        Resource = "arn:aws:s3:::$BucketName/models/*"
      }
    )
  } | ConvertTo-Json -Depth 5 -Compress

  $policyPath = Join-Path $env:TEMP "fog-copilot-s3-policy.json"
  [System.IO.File]::WriteAllText($policyPath, $policyJson)
  aws s3api put-bucket-policy --bucket $BucketName --policy "file://$policyPath"

  $corsJson = @{
    CORSRules = @(
      @{
        AllowedOrigins = @("*")
        AllowedMethods = @("GET", "HEAD")
        AllowedHeaders = @("*")
        ExposeHeaders = @("Content-Length", "Content-Type", "ETag")
        MaxAgeSeconds = 86400
      }
    )
  } | ConvertTo-Json -Depth 5 -Compress

  $corsPath = Join-Path $env:TEMP "fog-copilot-s3-cors.json"
  [System.IO.File]::WriteAllText($corsPath, $corsJson)
  aws s3api put-bucket-cors --bucket $BucketName --cors-configuration "file://$corsPath"
}

Write-Host "4. Verifying '$ModelKey' in S3 bucket '$BucketName'..." -ForegroundColor Cyan
$prevErrorAction = $ErrorActionPreference
$ErrorActionPreference = "Continue"
aws s3api head-object --bucket $BucketName --key $ModelKey 2>$null | Out-Null
$objectExists = ($LASTEXITCODE -eq 0)
$ErrorActionPreference = $prevErrorAction

if ($UploadModel -or (-not $objectExists)) {
  if (-not (Test-Path $LocalModelFile)) {
    Write-Error "Local model file '$LocalModelFile' not found and S3 object '$ModelKey' is missing."
  }
  Write-Host "   Uploading '$LocalModelFile' to s3://$BucketName/$ModelKey..." -ForegroundColor Yellow
  aws s3 cp $LocalModelFile "s3://$BucketName/$ModelKey" `
    --region $Region `
    --content-type "application/octet-stream" `
    --cache-control "public, max-age=31536000, immutable"
} else {
  Write-Host "   Model already present in S3 (skipping upload)." -ForegroundColor Green
}

$ModelUrl = "https://$BucketName.s3.$Region.amazonaws.com/$ModelKey"
Write-Host "   Model URL: $ModelUrl" -ForegroundColor Green

Write-Host "5. Ensuring Amplify Gen 3 app '$AppName' exists and setting VITE_MODEL_URL..." -ForegroundColor Cyan
$prevErrorAction = $ErrorActionPreference
$ErrorActionPreference = "Continue"
aws amplifygen3 app get --app $AppName --region $Region 2>$null | Out-Null
$appExists = ($LASTEXITCODE -eq 0)
$ErrorActionPreference = $prevErrorAction

if (-not $appExists) {
  aws amplifygen3 create --name $AppName --region $Region --yes
}
aws amplifygen3 var set VITE_MODEL_URL $ModelUrl -e preview --app $AppName --region $Region
if (-not [string]::IsNullOrWhiteSpace($RoadApiUrl)) {
  aws amplifygen3 var set VITE_ROAD_API_URL $RoadApiUrl -e preview --app $AppName --region $Region
}

Write-Host "6. Running local production build check..." -ForegroundColor Cyan
$envContent = "VITE_MODEL_URL=$ModelUrl`n"
if (-not [string]::IsNullOrWhiteSpace($RoadApiUrl)) {
  $envContent += "VITE_ROAD_API_URL=$RoadApiUrl`n"
}
[System.IO.File]::WriteAllText((Join-Path (Get-Location) ".env.production"), $envContent)
pnpm build
if ($LASTEXITCODE -ne 0) { Write-Error "Local build failed." }

Write-Host "7. Deploying web app to AWS Amplify Gen 3 (preview, region: $Region)..." -ForegroundColor Cyan
aws amplifygen3 deploy --app $AppName --region $Region
