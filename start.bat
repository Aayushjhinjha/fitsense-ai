@echo off
REM FitSense AI - ek double-click mein backend + frontend dono chalao
cd /d "%~dp0"

start "FitSense Backend" cmd /k "cd /d %~dp0backend && ..\.venv\Scripts\python.exe -m uvicorn main:app --reload"
start "FitSense Frontend" cmd /k "cd /d %~dp0frontend && npm start"

echo Backend aur Frontend alag-alag windows mein start ho rahe hain.
echo Browser mein http://localhost:3000 khulega (1-2 minute lag sakte hain).
timeout /t 5 >nul
