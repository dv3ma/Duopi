# =====================================================================
# Минимальный тест SetCtlColors: что реально перекрашивается.
#  - label A: SetCtlColors ПОСЛЕ создания (ожидаем: красный на чёрном)
#  - label B: без SetCtlColors (контроль — чёрный на белом)
#  - диалог $0: SetCtlColors (фон страницы)
#  - $HWNDPARENT: SetCtlColors (фон нижней панели + кнопки)
# Сборка: makensis build\colortest.nsi  (файл должен быть UTF-8 с BOM!)
# =====================================================================
Unicode true

!include "nsDialogs.nsh"
!include "LogicLib.nsh"
!include "WinMessages.nsh"

Name "duopi color"
OutFile "colortest.exe"
RequestExecutionLevel user

Page custom ColorCreate

Function ColorCreate
  nsDialogs::Create 1018
  Pop $0

  # фон страницы
  SetCtlColors $0 "0xE6EEFB" "0x0E1428"
  # фон нижней панели + кнопки
  SetCtlColors $HWNDPARENT "0xE6EEFB" "0x0E1428"

  # A: label со СВОИМИ цветами (после создания)
  ${NSD_CreateLabel} 10u 10u 300u 16u "A: SetCtlColors after create"
  Pop $1
  SetCtlColors $1 "0xFF6644" "0x1B2440"

  # B: label без SetCtlColors (контроль)
  ${NSD_CreateLabel} 10u 34u 300u 16u "B: no SetCtlColors (control)"
  Pop $2

  # C: кнопка со СВОИМИ цветами
  ${NSD_CreateButton} 10u 60u 120u 24u "C: my colors"
  Pop $3
  SetCtlColors $3 "0xFF6644" "0x1B2440"

  # branding-текст нижней панели
  System::Call 'user32::GetDlgItem(p $HWNDPARENT, i 1028) p .r4'
  SetCtlColors $R4 "0xC9D6EC" "0x0E1428"

  nsDialogs::Show
FunctionEnd

Section ""
SectionEnd
