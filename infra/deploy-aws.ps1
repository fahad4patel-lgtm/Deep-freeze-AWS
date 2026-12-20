param(
    [string]$StackName = "deepfreeze-prod",
    [string]$Region = "us-east-1"
)

$ErrorActionPreference = "Stop"

function Require-Tool {
    param([string]$Name, [string]$InstallHint)
    if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
        throw "Required CLI '$Name' was not found on PATH. $InstallHint"
    }
}

Write-Host "==> Checking deployment prerequisites..." -ForegroundColor Cyan
Require-Tool -Name "docker" -InstallHint "Start or install Docker Desktop."
Require-Tool -Name "aws" -InstallHint "Install AWS CLI v2 (https://aws.amazon.com/cli/)."
Require-Tool -Name "sam" -InstallHint "Install AWS SAM CLI (https://docs.aws.amazon.com/serverless-application-model/)."
Require-Tool -Name "npm.cmd" -InstallHint "Install Node.js LTS."

docker info --format "{{.ServerVersion}}" | Out-Null
if ($LASTEXITCODE -ne 0) {
    throw "Docker daemon is not running. Start Docker Desktop before running sam build."
}

aws sts get-caller-identity --output json | Out-Null
if ($LASTEXITCODE -ne 0) {
    throw "AWS credentials are not configured. Run 'aws configure' first."
}

$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
Push-Location $RepoRoot

try {
    Write-Host "==> Building AWS SAM backend container image..." -ForegroundColor Cyan
    sam build --template-file infra/template.yaml
    if ($LASTEXITCODE -ne 0) { throw "sam build failed." }

    Write-Host "==> Deploying backend + S3/CloudFront stack '$StackName' in '$Region'..." -ForegroundColor Cyan
    sam deploy `
        --template-file .aws-sam/build/template.yaml `
        --stack-name $StackName `
        --region $Region `
        --resolve-s3 `
        --resolve-image-repos `
        --capabilities CAPABILITY_IAM `
        --no-confirm-changeset `
        --no-fail-on-empty-changeset
    if ($LASTEXITCODE -ne 0) { throw "sam deploy failed." }

    Write-Host "==> Reading stack outputs..." -ForegroundColor Cyan
    $stackJson = aws cloudformation describe-stacks `
        --stack-name $StackName `
        --region $Region `
        --output json
    if ($LASTEXITCODE -ne 0) { throw "Failed to describe CloudFormation stack '$StackName'." }

    $outputs = ($stackJson | ConvertFrom-Json).Stacks[0].Outputs
    $outMap = @{}
    foreach ($item in $outputs) {
        $outMap[$item.OutputKey] = $item.OutputValue
    }

    $apiEndpoint = $outMap["ApiEndpoint"]
    $bucketName = $outMap["FrontendBucketName"]
    $distId = $outMap["CloudFrontDistributionId"]
    $frontendUrl = $outMap["FrontendUrl"]

    Write-Host "==> Building React frontend against $apiEndpoint..." -ForegroundColor Cyan
    $prevApiBase = $env:VITE_API_BASE_URL
    try {
        $env:VITE_API_BASE_URL = $apiEndpoint
        npm.cmd --prefix frontend run build
        if ($LASTEXITCODE -ne 0) { throw "Frontend Vite build failed." }
    }
    finally {
        $env:VITE_API_BASE_URL = $prevApiBase
    }

    Write-Host "==> Uploading compiled frontend to s3://$bucketName..." -ForegroundColor Cyan
    aws s3 sync frontend/dist "s3://$bucketName" --delete --region $Region --exclude "index.html"
    if ($LASTEXITCODE -ne 0) { throw "S3 asset sync failed." }

    aws s3 cp frontend/dist/index.html "s3://$bucketName/index.html" `
        --region $Region `
        --cache-control "no-cache, no-store, must-revalidate" `
        --content-type "text/html"
    if ($LASTEXITCODE -ne 0) { throw "S3 index.html upload failed." }

    if ($distId -and $distId -ne "DISABLED") {
        Write-Host "==> Creating CloudFront invalidation for $distId..." -ForegroundColor Cyan
        aws cloudfront create-invalidation --distribution-id $distId --paths "/*" | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "CloudFront invalidation failed." }
    } else {
        Write-Host "==> CloudFront disabled; dashboard served from S3 static website endpoint." -ForegroundColor Yellow
    }

    Write-Host ""
    Write-Host "Deployment complete!" -ForegroundColor Green
    Write-Host "  Dashboard HTTPS : $($outMap['FrontendHttpsUrl'])"
    Write-Host "  Website URL     : $frontendUrl"
    Write-Host "  API Endpoint    : $apiEndpoint"
    Write-Host "  Health Check    : $apiEndpoint/health"
    Write-Host "  DynamoDB Table  : $($outMap['DynamoDBTableName'])"
    Write-Host "  Reports Bucket  : $($outMap['ReportsBucketName'])"
}
finally {
    Pop-Location
}
