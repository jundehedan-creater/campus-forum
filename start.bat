@echo off
cd /d "%~dp0"
echo ========================================
echo   校园论坛 - 启动中...
echo ========================================
echo.
if not exist "node_modules" (
  echo 首次运行，正在安装依赖...
  call npm install
)
echo 启动服务器...
start http://localhost:3000
node server.js
pause
