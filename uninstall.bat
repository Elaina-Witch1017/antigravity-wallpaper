@echo off
chcp 65001 >nul
setlocal

set "DEST=%USERPROFILE%\.gemini\config\plugins\antigravity-wallpaper"

echo ============================================
echo   Antigravity 壁纸工坊 (antigravity-wallpaper) 卸载程序
echo ============================================
echo.

if exist "%DEST%" (
  rmdir /s /q "%DEST%"
  echo [完成] 已移除插件目录: %DEST%
) else (
  echo [提示] 未发现已安装的插件目录。
)

echo.
echo 说明：你上传的壁纸文件仍安全保留在:
echo       %USERPROFILE%\.gemini\config\antigravity-wallpaper
echo       如不再需要可手动删除该文件夹。
echo.
pause
