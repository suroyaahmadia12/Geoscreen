@echo off
title GeoScreen - Local Server
cd /d "%~dp0"

echo ============================================================
echo   GeoScreen - Window Screening Fragmen Batuan
echo ============================================================
echo.

set "PYEXE="
if exist "%LOCALAPPDATA%\Programs\Python\Python314\python.exe" set "PYEXE=%LOCALAPPDATA%\Programs\Python\Python314\python.exe"
if defined PYEXE goto found_py
if exist "%LOCALAPPDATA%\Programs\Python\Python313\python.exe" set "PYEXE=%LOCALAPPDATA%\Programs\Python\Python313\python.exe"
if defined PYEXE goto found_py
if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" set "PYEXE=%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
if defined PYEXE goto found_py
if exist "%LOCALAPPDATA%\Programs\Python\Python311\python.exe" set "PYEXE=%LOCALAPPDATA%\Programs\Python\Python311\python.exe"
if defined PYEXE goto found_py
if exist "%LOCALAPPDATA%\Programs\Python\Python310\python.exe" set "PYEXE=%LOCALAPPDATA%\Programs\Python\Python310\python.exe"
if defined PYEXE goto found_py

where py >nul 2>nul
if %errorlevel%==0 goto use_py_launcher

echo [!] Python 3 tidak ditemukan. Membuka index.html langsung...
start "" "index.html"
pause
exit /b

:use_py_launcher
echo Menggunakan Python Launcher...
echo Browser akan terbuka otomatis ke http://localhost:8765
echo Biarkan jendela ini tetap terbuka selama memakai GeoScreen.
echo.
start "" "http://localhost:8765"
py -3 -m http.server 8765 --bind 127.0.0.1
pause
exit /b

:found_py
echo Menggunakan Python: %PYEXE%
echo Browser akan terbuka otomatis ke http://localhost:8765
echo Biarkan jendela ini tetap terbuka selama memakai GeoScreen.
echo.
start "" "http://localhost:8765"
"%PYEXE%" -m http.server 8765 --bind 127.0.0.1
pause
