param(
  [string]$Region = "ap-south-1",
  [string]$FunctionName = "fog-copilot-road",
  [string]$RoleName = "fog-copilot-road-lambda-role",
  [string]$ApiName = "fog-copilot-road-api",
  [string]$SourceFile = "services/road-api/index.mjs"
)

$ErrorActionPreference = "Stop"

Write-Host "1. Checking AWS identity..." -ForegroundColor Cyan
$AccountId = (aws sts get-caller-identity --query "Account" --output text)
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($AccountId)) {
  Write-Error "Not authenticated to AWS. Run 'aws login' first."
}
Write-Host "   Account: $AccountId | Region: $Region"

Write-Host "2. Ensuring IAM execution role '$RoleName'..." -ForegroundColor Cyan
$prev = $ErrorActionPreference; $ErrorActionPreference = "Continue"
$RoleArn = (aws iam get-role --role-name $RoleName --query "Role.Arn" --output text 2>$null)
$roleExists = ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace($RoleArn))
$ErrorActionPreference = $prev

if (-not $roleExists) {
  $trustJson = @{
    Version = "2012-10-17"
    Statement = @(
      @{
        Effect = "Allow"
        Principal = @{ Service = "lambda.amazonaws.com" }
        Action = "sts:AssumeRole"
      }
    )
  } | ConvertTo-Json -Depth 5 -Compress
  $trustPath = Join-Path $env:TEMP "fog-road-trust.json"
  [System.IO.File]::WriteAllText($trustPath, $trustJson)

  $RoleArn = (aws iam create-role --role-name $RoleName --assume-role-policy-document "file://$trustPath" --query "Role.Arn" --output text)
  aws iam attach-role-policy --role-name $RoleName --policy-arn "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
  Write-Host "   Waiting 10s for IAM role propagation..." -ForegroundColor Yellow
  Start-Sleep -Seconds 10
}

Write-Host "3. Packaging '$SourceFile'..." -ForegroundColor Cyan
$zipPath = Join-Path $env:TEMP "fog-copilot-road.zip"
Compress-Archive -Path $SourceFile -DestinationPath $zipPath -Force

Write-Host "4. Creating/updating Lambda '$FunctionName'..." -ForegroundColor Cyan
$prev = $ErrorActionPreference; $ErrorActionPreference = "Continue"
$LambdaArn = (aws lambda get-function --function-name $FunctionName --region $Region --query "Configuration.FunctionArn" --output text 2>$null)
$fnExists = ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace($LambdaArn))
$ErrorActionPreference = $prev

if (-not $fnExists) {
  $LambdaArn = (aws lambda create-function `
    --function-name $FunctionName `
    --runtime nodejs22.x `
    --handler index.handler `
    --role $RoleArn `
    --zip-file "fileb://$zipPath" `
    --timeout 8 `
    --memory-size 256 `
    --region $Region `
    --query "FunctionArn" --output text)
} else {
  aws lambda update-function-code --function-name $FunctionName --zip-file "fileb://$zipPath" --region $Region | Out-Null
  aws lambda wait function-updated --function-name $FunctionName --region $Region
}

Write-Host "5. Setting CloudWatch log retention (7 days)..." -ForegroundColor Cyan
$logGroup = "/aws/lambda/$FunctionName"
$prev = $ErrorActionPreference; $ErrorActionPreference = "Continue"
aws logs create-log-group --log-group-name $logGroup --region $Region 2>$null | Out-Null
$ErrorActionPreference = $prev
aws logs put-retention-policy --log-group-name $logGroup --retention-in-days 7 --region $Region | Out-Null

Write-Host "6. Ensuring HTTP API Gateway '$ApiName'..." -ForegroundColor Cyan
$ApiId = (aws apigatewayv2 get-apis --region $Region --query "Items[?Name=='$ApiName'].ApiId | [0]" --output text)
if ([string]::IsNullOrWhiteSpace($ApiId) -or $ApiId -eq "None") {
  $corsJson = @{
    AllowOrigins = @("*")
    AllowMethods = @("POST", "OPTIONS")
    AllowHeaders = @("Content-Type")
    MaxAge = 3600
  } | ConvertTo-Json -Depth 4 -Compress
  $corsPath = Join-Path $env:TEMP "fog-road-cors.json"
  [System.IO.File]::WriteAllText($corsPath, $corsJson)

  $ApiId = (aws apigatewayv2 create-api `
    --name $ApiName `
    --protocol-type HTTP `
    --cors-configuration "file://$corsPath" `
    --region $Region `
    --query "ApiId" --output text)

  $IntegrationId = (aws apigatewayv2 create-integration `
    --api-id $ApiId `
    --integration-type AWS_PROXY `
    --integration-uri $LambdaArn `
    --payload-format-version 2.0 `
    --region $Region `
    --query "IntegrationId" --output text)

  aws apigatewayv2 create-route `
    --api-id $ApiId `
    --route-key "POST /road" `
    --target "integrations/$IntegrationId" `
    --region $Region | Out-Null

  # Single quotes around '$default' prevent PowerShell from expanding it!
  aws apigatewayv2 create-stage `
    --api-id $ApiId `
    --stage-name '$default' `
    --auto-deploy `
    --default-route-settings "ThrottlingBurstLimit=10,ThrottlingRateLimit=5" `
    --region $Region | Out-Null

  $prev = $ErrorActionPreference; $ErrorActionPreference = "Continue"
  aws lambda add-permission `
    --function-name $FunctionName `
    --statement-id apigw-road-invoke `
    --action lambda:InvokeFunction `
    --principal apigateway.amazonaws.com `
    --source-arn "arn:aws:execute-api:${Region}:${AccountId}:${ApiId}/*/*/road" `
    --region $Region 2>$null | Out-Null
  $ErrorActionPreference = $prev
}

$RoadApiUrl = "https://$ApiId.execute-api.$Region.amazonaws.com/road"
Write-Host ""
Write-Host "Road API deployed successfully!" -ForegroundColor Green
Write-Host "VITE_ROAD_API_URL=$RoadApiUrl" -ForegroundColor Green