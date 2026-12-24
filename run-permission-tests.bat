@echo off
python tests\run_permission_checks.py --target both
if errorlevel 1 exit /b 1
