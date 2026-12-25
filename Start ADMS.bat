@echo off
title ADMS
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo First run: installing. This takes several minutes.
  python -m venv .venv || goto :failed
  ".venv\Scripts\python.exe" -m pip install -r requirements.txt || goto :failed
)
if not exist ".env" copy ".env.example" ".env" >nul
".venv\Scripts\python.exe" run_app.py %*
if errorlevel 1 goto :failed
exit /b 0
:failed
echo.
echo ADMS could not start. The message above says why.
pause
exit /b 1
