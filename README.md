## How to run the code
1. pnpm install
2. pnpm build
3. pnpm test
4. pip install ultralytics onnx onnxslim
5. python scripts/export_yolo_onnx.py
6. pnpm dev
7. On your Android phone (same Wi-Fi), open https://<YOUR-PC-IP>:5173 in Chrome and accept the local dev certificate warning once.
8. To run the AWS deployment, run `./scripts/depoly_aws.ps1`
