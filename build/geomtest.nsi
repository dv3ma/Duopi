# =====================================================================
# Диагностика внешнего вида страниц установщика (стенд, макет 1:1
# с реальным скриптом: MUI2, те же define от electron-builder, те же
# страницы). Пишет замеры в geom.log и оставляет окно для скриншота.
# Сборка: makensis build\geomtest.nsi
# =====================================================================
Unicode true

# ——— как electron-builder передаёт define (до include MUI2) ———
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_RIGHT
!define MUI_HEADERIMAGE_BITMAP "C:\Users\Dmitriy\duopi\assets\nsis-header.bmp"
!define MUI_WELCOMEFINISHPAGE_BITMAP "C:\Users\Dmitriy\duopi\assets\nsis-sidebar.bmp"

# ——— тест: убираем MUI-шапку до включения MUI2 ———
!undef MUI_HEADERIMAGE
!undef MUI_HEADERIMAGE_RIGHT
!undef MUI_HEADERIMAGE_BITMAP
!undef MUI_WELCOMEFINISHPAGE_BITMAP

!include "MUI2.nsh"
!include "nsDialogs.nsh"
!include "LogicLib.nsh"
!include "WinMessages.nsh"

Name "duopi geom"
OutFile "geomtest.exe"
RequestExecutionLevel user
ShowInstDetails nevershow

!define PAGE_BG "0x0E1428"
!define PAGE_FG "0xE6EEFB"
!define PAGE_SUB "0xC9D6EC"

Page custom WelcomeCreate
!insertmacro MUI_PAGE_INSTFILES
Page custom FinishCreate

!insertmacro MUI_LANGUAGE "Russian"

Var Banner
Var L1
Var L2

Function LogLine
  FileOpen $R9 "$EXEDIR\geom.log" a
  FileWrite $R9 "$R0$\r$\n"
  FileClose $R9
FunctionEnd

# $R8 = hwnd — пишет id/rect/rect клиента в geom.log
Function DumpWin
  System::Call 'user32::GetDlgCtrlID(p rR8) i .r0'
  StrCpy $R7 "id=$R0"
  System::Call 'user32::GetWindowRect(p rR8, *i .r1, .r2, .r3, .r4)'
  IntOp $R3 $R3 - $R1
  IntOp $R4 $R4 - $R2
  StrCpy $R0 "$R7 win=$R1,$R2 size=$R3 x $R4"
  System::Call 'user32::GetClientRect(p rR8, *i .r1, .r2, .r3, .r4)'
  IntOp $R3 $R3 - $R1
  IntOp $R4 $R4 - $R2
  StrCpy $R0 "$R0 client=$R3 x $R4"
  Call LogLine
FunctionEnd

Function WelcomeCreate
  nsDialogs::Create 1018
  Pop $0

  # цвета как в реальном скрипте
  SetCtlColors $HWNDPARENT "${PAGE_FG}" "${PAGE_BG}"
  SetCtlColors $0 "${PAGE_FG}" "${PAGE_BG}"

  # замеряем ДО создания контролов: шапка MUI, кнопки, линии
  StrCpy $R0 "--- welcome: controls before create ---"
  Call LogLine
  System::Call 'user32::GetDlgItem(p $HWNDPARENT, i 1) p .r8'
  Call DumpWin
  System::Call 'user32::GetDlgItem(p $HWNDPARENT, i 2) p .r8'
  Call DumpWin
  System::Call 'user32::GetDlgItem(p $HWNDPARENT, i 3) p .r8'
  Call DumpWin
  System::Call 'user32::GetDlgItem(p $HWNDPARENT, i 1028) p .r8'
  Call DumpWin
  System::Call 'user32::GetDlgItem(p $HWNDPARENT, i 1034) p .r8'
  Call DumpWin
  System::Call 'user32::GetDlgItem(p $HWNDPARENT, i 1036) p .r8'
  Call DumpWin
  System::Call 'user32::GetDlgItem(p $HWNDPARENT, i 1045) p .r8'
  Call DumpWin
  System::Call 'user32::GetDlgItem(p $HWNDPARENT, i 1018) p .r8'
  Call DumpWin
  StrCpy $R8 $HWNDPARENT
  Call DumpWin
  StrCpy $R8 $0
  Call DumpWin

  # наши контролы — те же выражения, что в реальном скрипте
  ${NSD_CreateBitmap} 0 0 100% 61u ""
  Pop $Banner
  StrCpy $R0 "banner(100%) hwnd=$Banner"
  Call LogLine
  StrCpy $R8 $Banner
  Call DumpWin

  ${NSD_CreateLabel} 10u 66u 100%-20u 16u "Добро пожаловать!"
  Pop $L1
  StrCpy $R8 $L1
  Call DumpWin

  ${NSD_CreateLabel} 10u 84u 100%-20u 60u "Мастер установки установит duopi na kompyuter — shirokaya stroka."
  Pop $L2
  StrCpy $R8 $L2
  Call DumpWin

  # перекраска кнопок/линий (шапку MUI убрали define'ом)
  System::Call 'user32::GetDlgItem(p $HWNDPARENT, i 1) p .r8'
  SetCtlColors $R8 "${PAGE_FG}" "${PAGE_BG}"
  System::Call 'user32::GetDlgItem(p $HWNDPARENT, i 2) p .r8'
  SetCtlColors $R8 "${PAGE_FG}" "${PAGE_BG}"
  System::Call 'user32::GetDlgItem(p $HWNDPARENT, i 3) p .r8'
  SetCtlColors $R8 "${PAGE_FG}" "${PAGE_BG}"
  System::Call 'user32::GetDlgItem(p $HWNDPARENT, i 1028) p .r8'
  SetCtlColors $R8 "${PAGE_SUB}" "${PAGE_BG}"
  System::Call 'user32::GetDlgItem(p $HWNDPARENT, i 1036) p .r8'
  SetCtlColors $R8 "${PAGE_BG}" "${PAGE_BG}"
  System::Call 'user32::GetDlgItem(p $HWNDPARENT, i 1045) p .r8'
  SetCtlColors $R8 "${PAGE_BG}" "${PAGE_BG}"

  StrCpy $R0 "--- end welcome ---"
  Call LogLine

  nsDialogs::Show
FunctionEnd

Function FinishCreate
  nsDialogs::Create 1018
  Pop $0
  SetCtlColors $HWNDPARENT "${PAGE_FG}" "${PAGE_BG}"
  SetCtlColors $0 "${PAGE_FG}" "${PAGE_BG}"
  ${NSD_CreateLabel} 10u 20u 100%-20u 30u "Готово!"
  Pop $0
  nsDialogs::Show
FunctionEnd

# NSIS требует хотя бы одну секцию (в реальном скрипте это install)
Section ""
SectionEnd
