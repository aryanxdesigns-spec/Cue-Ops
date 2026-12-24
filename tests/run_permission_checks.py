"""Single entry point for static and black-box CueOps permission tests."""
import subprocess, sys
from pathlib import Path
root = Path(__file__).resolve().parent
subprocess.run([sys.executable, str(root / "permission_model_smoke.py")], check=True)
subprocess.run([sys.executable, str(root / "permission_api_suite.py"), *sys.argv[1:]], check=True)
