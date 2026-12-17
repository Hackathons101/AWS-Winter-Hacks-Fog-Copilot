<#
.SYNOPSIS
  Phase 0 AWS Deployment Script:
  1. Creates an S3 bucket for ONNX model weights with CORS + public-read on /models/*
  2. Uploads public/models/yolo11n_320.onnx to S3
  3. Writes .env.production with VITE_MODEL_URL pointing to S3
  4. Builds locally and deploys the PWA to AWS Amplify Gen 3 (HTTPS)
#>

param(
  [string]$Region = "ap-south-1",
  [string]$AppName = "fog-copilot",
  [string]$ModelFile = "public/models/yolo11n_320.onnx"
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $ModelFile)) {
  Write-Error "Model file not found at '$ModelFile'. Run 'python scripts/export_yolo_onnx.py' first."
}

Write-Host "1. Checking AWS identity..." -ForegroundColor Cyan
$AccountId = (aws sts get-caller-identity --query "Account" --output text)
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($AccountId)) {
  Write-Error "Not authenticated to AWS. Run 'aws login' first."
}
Write-Host "   AWS Account: $AccountId | Region: $Region"

$BucketName = "fog-copilot-models-$AccountId-$Region"
Write-Host "2. Ensuring S3 bucket '$BucketName' exists..." -ForegroundColor Cyan

$bucketExists = $true
aws s3api head-bucket --bucket $BucketName 2>$null
if ($LASTEXITCODE -ne 0) { $bucketExists = $false }

if (-not $bucketExists) {
  if ($Region -eq "us-east-1") {
    aws s3api create-bucket --bucket $BucketName --region $Region
  } else {
    aws s3api create-bucket --bucket $BucketName --region $Region --create-bucket-configuration LocationConstraint=$Region
  }
}

Write-Host "3. Configuring S3 public-read for /models/* and CORS..." -ForegroundColor Cyan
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

Write-Host "4. Uploading model weights to S3..." -ForegroundColor Cyan
aws s3 cp $ModelFile "s3://$BucketName/models/yolo11n_320.onnx" `
  --region $Region `
  --content-type "application/octet-stream" `
  --cache-control "public, max-age=31536000, immutable"

$ModelUrl = "https://$BucketName.s3.$Region.amazonaws.com/models/yolo11n_320.onnx"
Write-Host "   Model URL: $ModelUrl" -ForegroundColor Green

Write-Host "5. Ensuring Amplify Gen 3 app exists and setting VITE_MODEL_URL..." -ForegroundColor Cyan
aws amplifygen3 app get --app $AppName --region $Region 2>$null
if ($LASTEXITCODE -ne 0) {
  aws amplifygen3 create --name $AppName --region $Region --yes
}
aws amplifygen3 var set VITE_MODEL_URL $ModelUrl -e preview --region $Region

Write-Host "6. Running local production build check..." -ForegroundColor Cyan
[System.IO.File]::WriteAllText((Join-Path (Get-Location) ".env.production"), "VITE_MODEL_URL=$ModelUrl`n")
npm run build
if ($LASTEXITCODE -ne 0) { Write-Error "Local build failed." }

Write-Host "7. Deploying web app to AWS Amplify Gen 3 (region: $Region)..." -ForegroundColor Cyan
aws amplifygen3 deploy --region $Region
