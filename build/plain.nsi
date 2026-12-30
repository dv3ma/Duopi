# =====================================================================
# Стенд №2: БЕЗ MUI2 — только nsDialogs. Проверяем:
#  1) исчезает ли белая MUI-шапка;
#  2) темнеет ли SetCtlColors $HWNDPARENT нижнюю панель и кнопки;
#  3) геометрию "100%" и "280u" (реальный баннер с картинкой).
# Сборка: makensis build\plain.nsi
# =====================================================================
Unicode true

!include "nsDialogs.nsh"
!include "LogicLib.nsh"
!include "WinMessages.nsh"

Name "duopi plain"
OutFile "plaintest.exe"
RequestExecutionLevel user
ShowInstDetails nevershow

!define PAGE_BG "0x0E1428"
!define PAGE_FG "0xE6EEFB"
!define PAGE_SUB "0xC9D6EC"
!define PAGE_ACCENT "0x9ACDFF"

Page custom WelcomeCreate
Page instfiles
Page custom FinishCreate

Function LoadBanner
  InitPluginsDir
  File /oname=$PLUGINSDIR\banner.bmp "C:\Users\Dmitriy\duopi\assets\installer-banner.bmp"
FunctionEnd

Function WelcomeCreate
  nsDialogs::Create 1018
  Pop $0
  SetCtlColors $HWNDPARENT "${PAGE_FG}" "${PAGE_BG}"
  SetCtlColors $0 "${PAGE_FG}" "${PAGE_BG}"

  Call LoadBanner
  ${NSD_CreateBitmap} 0 0 100% 61u ""
  Pop $1
  System::Call 'user32::LoadImageW(0, w "$PLUGINSDIR\banner.bmp", i 0, i 0, i 0, i 0x10) p .r2'
  SendMessage $1 ${STM_SETIMAGE} ${IMAGE_BITMAP} $2
  SetCtlColors $1 "${PAGE_BG}" "${PAGE_BG}"

  # L1: x=10u ширина 100% | L2: x=10u ширина 280u | L3: x=10u ширина 100%-20u
  ${NSD_CreateLabel} 10u 66u 100% 16u "L1 100% Добро пожаловать!"
  Pop $3
  SetCtlColors $3 "${PAGE_FG}" "${PAGE_BG}"

  ${NSD_CreateLabel} 10u 86u 280u 16u "L2 280u Мастер установки установит duopi на ваш компьютер — широкая строка для проверки переноса."
  Pop $4
  SetCtlColors $4 "${PAGE_SUB}" "${PAGE_BG}"

  ${NSD_CreateLabel} 10u 116u 100%-20u 16u "L3 100%-20u (старое выражение)"
  Pop $5
  SetCtlColors $5 "${PAGE_ACCENT}" "${PAGE_BG}"

  # перекраска кнопок и branding-текста нижней панели
  # внимание: System::Call .R6 -> $R6 (заглавные), .r6 -> $6 — раньше был рассинхрон
  System::Call 'user32::GetDlgItem(p $HWNDPARENT, i 1) p .R6'
  SetCtlColors $R6 "${PAGE_FG}" "${PAGE_BG}"
  System::Call 'user32::GetDlgItem(p $HWNDPARENT, i 2) p .R6'
  SetCtlColors $R6 "${PAGE_FG}" "${PAGE_BG}"
  System::Call 'user32::GetDlgItem(p $HWNDPARENT, i 3) p .R6'
  SetCtlColors $R6 "${PAGE_FG}" "${PAGE_BG}"
  System::Call 'user32::GetDlgItem(p $HWNDPARENT, i 1028) p .R6'
  SetCtlColors $R6 "${PAGE_SUB}" "${PAGE_BG}"

  # принудительная перерисовка: цвета могли примениться, но фон не стёрся
  System::Call 'user32::RedrawWindow(p $HWNDPARENT, p 0, p 0, i 0x185)'

  nsDialogs::Show
FunctionEnd

Function FinishCreate
  nsDialogs::Create 1018
  Pop $0
  SetCtlColors $HWNDPARENT "${PAGE_FG}" "${PAGE_BG}"
  SetCtlColors $0 "${PAGE_FG}" "${PAGE_BG}"
  ${NSD_CreateBitmap} 0 0 100% 61u ""
  Pop $1
  System::Call 'user32::LoadImageW(0, w "$PLUGINSDIR\banner.bmp", i 0, i 0, i 0, i 0x10) p .r2'
  SendMessage $1 ${STM_SETIMAGE} ${IMAGE_BITMAP} $2
  ${NSD_CreateLabel} 10u 70u 280u 40u "Установка завершена! duopi успешно установлен. С Новым годом!"
  Pop $3
  SetCtlColors $3 "${PAGE_ACCENT}" "${PAGE_BG}"
  ${NSD_CreateCheckBox} 10u 120u 280u 15u "Запустить duopi"
  Pop $4
  SetCtlColors $4 "${PAGE_FG}" "${PAGE_BG}"
  nsDialogs::Show
FunctionEnd

Section ""
  SetOutPath $TEMP
SectionEnd
