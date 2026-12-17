@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Kuran metni ve mealler kendi sitenize aliniyor...
node scripts\veri-indir.mjs
echo.
pause
