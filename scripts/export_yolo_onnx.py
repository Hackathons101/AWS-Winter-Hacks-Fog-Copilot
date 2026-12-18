"""
Export YOLO11n (or YOLOv8n fallback) to ONNX (320x320) for Fog Copilot Worker 1.

Usage:
  pip install ultralytics onnx onnxslim
  python scripts/export_yolo_onnx.py
"""

import argparse
import shutil
from pathlib import Path
from ultralytics import YOLO


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", default="yolo11n.pt", help="Ultralytics weights (e.g. yolo11n.pt, yolov8n.pt)")
    parser.add_argument("--imgsz", type=int, default=320, help="Square input size (default: 320)")
    parser.add_argument("--half", action="store_true", help="Export FP16 weights (WebGPU only)")
    args = parser.parse_args()

    out_dir = Path("app/public/models")
    out_dir.mkdir(parents=True, exist_ok=True)
    target_path = out_dir / "yolo11n_320.onnx"

    print(f"Loading {args.model} and exporting {args.imgsz}x{args.imgsz} ONNX...")
    model = YOLO(args.model)
    exported = Path(
        model.export(
            format="onnx",
            imgsz=args.imgsz,
            simplify=True,
            opset=17,
            dynamic=False,
            half=args.half,
        )
    )

    shutil.move(str(exported), str(target_path))
    size_mb = target_path.stat().st_size / (1024 * 1024)
    print(f"Saved ONNX model to {target_path} ({size_mb:.2f} MB)")


if __name__ == "__main__":
    main()
