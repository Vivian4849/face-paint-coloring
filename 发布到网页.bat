@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "PY=C:\Users\Xiangling_PC\.workbuddy\binaries\python\envs\default\Scripts\python.exe"
if not exist "%PY%" set "PY=python"

echo.
echo ============================================
echo   脸谱涂色 - 构建并发布到 GitHub Pages
echo ============================================
echo.

"%PY%" "scripts\publish.py" --pages -m "update %date% %time%"

echo.
if errorlevel 1 (
  echo [失败] 请把上面的红色报错截图发给小墨。
) else (
  echo [完成] 1-2 分钟后打开：https://vivian4849.github.io/face-paint-coloring/
)
echo.
pause
