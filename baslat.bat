@echo off
set R=%~dp0
start "talep" cmd /k "cd /d %R%services\talep && uvicorn main:app --port 8001"
start "envanter" cmd /k "cd /d %R%services\envanter && uvicorn main:app --port 8002"
start "envanter-grpc" cmd /k "cd /d %R%services\envanter && python grpc_server.py"
start "eslestirme" cmd /k "cd /d %R%services\eslestirme && uvicorn main:app --port 8003"
start "bildirim" cmd /k "cd /d %R%services\bildirim && node server.js"
start "gateway" cmd /k "cd /d %R%gateway && node server.js"
start "frontend" cmd /k "cd /d %R%frontend && npm run dev"