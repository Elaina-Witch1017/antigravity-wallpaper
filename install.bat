@echo off
chcp 65001 >nul
setlocal

set "SRC=%~dp0"
if "%SRC:~-1%"=="\" set "SRC=%SRC:~0,-1%"
set "DEST=%USERPROFILE%\.gemini\config\plugins\antigravity-wallpaper"

echo ============================================
echo   Antigravity 壁纸工坊 (antigravity-wallpaper) 安装程序
echo ============================================
echo 源目录: %SRC%
echo 目标目录: %DEST%
echo.

if not exist "%USERPROFILE%\.gemini\config\plugins" (
  mkdir "%USERPROFILE%\.gemini\config\plugins"
)

robocopy "%SRC%" "%DEST%" /MIR /R:1 /W:1 /XF "install.bat" "uninstall.bat" "*.tmp" "*.zip" "LICENSE" ".gitignore" /XD ".git" "node_modules" >nul
if errorlevel 8 (
  echo [错误] 复制文件失败，请检查目录权限或是否被占用。
  pause
  exit /b 1
)

echo [成功] 插件已安装/更新至:
echo        %DEST%
echo.
echo 提示：
echo  1. 已上传的壁纸与配置保存在 %USERPROFILE%\.gemini\config\antigravity-wallpaper
echo  2. 在 Antigravity 左侧「插件」页启用「Antigravity 壁纸工坊」即可在右侧栏使用！
echo.
pause
