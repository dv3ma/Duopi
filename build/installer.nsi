# =====================================================================
# duopi — полностью кастомный новогодний установщик Windows
#
# UI полностью свой (nsDialogs): тёмные страницы, баннер со шапкой
# Деда Мороза, свои заголовки и кнопки-чекбоксы. Логика установки,
# обновления, ярлыков, ассоциаций и деинсталлятора взята из шаблонов
# electron-builder (common / multiUser / installUtil / installer.nsh).
#
# Подключается через package.json → build.nsis.script
# =====================================================================

Var newStartMenuLink
Var oldStartMenuLink
Var newDesktopLink
Var oldDesktopLink
Var oldShortcutName
Var oldMenuDirectory
Var appExe
Var launchLink

# контролы кастомных страниц
Var ModeAll
Var ModeUser
Var ModeInfo
Var DirEdit
Var RunBox

!include "common.nsh"        # имя продукта, ссылки, StartApp, LogSet...
!include "MUI2.nsh"          # страница прогресса + страницы деинсталлятора
!include "multiUser.nsh"     # $installMode, setInstallMode*, FileFunc, UAC
!include "nsDialogs.nsh"     # кастомные страницы
!include "WinMessages.nsh"
!include "LogicLib.nsh"
# Своя реализация проверки «приложение запущено» (макрос шаблона
# _CHECK_APP_RUNNING использует ${GetProcessInfo}, который в un.-контексте
# вызывает обычную функцию _GetProcessInfo — NSIS это запрещает, а
# кастомный скрипт electron-builder собирается в один проход, без
# BUILD_UNINSTALLER). tasklist/findstr работает и в установщике, и в
# деинсталляторе. Определение ДО allowOnlyOneInstallerInstance.nsh:
# по !ifmacrondef шаблон пропустит свой getProcessInfo и оставит
# этот макрос в CHECK_APP_RUNNING.
!macro customCheckAppRunning
  nsExec::Exec `"$CmdPath" /C tasklist /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /FO CSV /NH | "$SYSDIR\findstr.exe" /B /I /C:"\"${APP_EXECUTABLE_FILENAME}\""`
  Pop $R0
  ${if} $R0 == 0
    MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK ccaStop IDCANCEL ccaQuit
    ccaQuit:
      Quit
    ccaStop:
      DetailPrint "$(appClosing)"
      nsExec::Exec `"$CmdPath" /C taskkill /IM "${APP_EXECUTABLE_FILENAME}" /F`
      Pop $R0
      Sleep 1000
  ${endIf}
!macroend

!include "allowOnlyOneInstallerInstance.nsh"
!include "StrContains.nsh"
!include "installUtil.nsh"   # uninstallOldVersion, handleUninstallResult, copyFile
!include "installer.nsh"     # макросы: registry, ссылки, ассоциации, extractAppPackage

# цвета страниц: тёмно-синий «зимний» фон, светлый текст
!define PAGE_BG "0x0E1428"
!define PAGE_FG "0xE6EEFB"
!define PAGE_SUB "0xC9D6EC"
!define PAGE_ACCENT "0x9ACDFF"

# WinConstants.nsh в NSIS 3 нет — константы, которых не хватает, сами
!ifndef IMAGE_BITMAP
  !define IMAGE_BITMAP 0
!endif

!ifdef INSTALL_MODE_PER_ALL_USERS
  RequestExecutionLevel admin
!else
  RequestExecutionLevel user
!endif

Var /GLOBAL keepShortcuts

# ───────────────────────── страницы установки ─────────────────────────
Page custom WelcomeCreate
!ifndef INSTALL_MODE_PER_ALL_USERS
  Page custom ModeCreate ModeLeave
!endif
!ifdef allowToChangeInstallationDirectory
  Page custom DirCreate DirLeave
!endif
!insertmacro MUI_PAGE_INSTFILES
Page custom FinishCreate FinishLeave

# ───────────────────── страницы деинсталлятора ────────────────────────
!insertmacro MUI_UNPAGE_WELCOME
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH

!insertmacro addLangs

# тёмный фон страницы (диалог nsDialogs + окно инсталлятора)
!macro PageDark
  SetCtlColors $HWNDPARENT "${PAGE_FG}" "${PAGE_BG}"
  SetCtlColors $0 "${PAGE_FG}" "${PAGE_BG}"
!macroend

# загрузка новогоднего баннера в $PLUGINSDIR
Function LoadBanner
  InitPluginsDir
  File /oname=$PLUGINSDIR\banner.bmp "${PROJECT_DIR}\assets\installer-banner.bmp"
FunctionEnd

# ======================== страница: приветствие =======================
Function WelcomeCreate
  nsDialogs::Create 1018
  Pop $0
  !insertmacro PageDark

  Call LoadBanner
  ${NSD_CreateBitmap} 0 0 100% 61u ""
  Pop $1
  SetCtlColors $1 "${PAGE_FG}" "${PAGE_BG}"
  System::Call 'user32::LoadImageW(0, w "$PLUGINSDIR\banner.bmp", i 0, i 0, i 0, i 0x10) p .r2'
  SendMessage $1 ${STM_SETIMAGE} ${IMAGE_BITMAP} $2

  ${NSD_CreateLabel} 10u 66u 100%-20u 16u "Добро пожаловать!"
  Pop $1
  SetCtlColors $1 "0xFFFFFF" "${PAGE_BG}"

  ${NSD_CreateLabel} 10u 84u 100%-20u 60u "Мастер установки установит duopi на ваш компьютер.$\r$\nНажмите «Далее», чтобы продолжить, или «Отмена», чтобы прервать установку."
  Pop $1
  SetCtlColors $1 "${PAGE_SUB}" "${PAGE_BG}"

  nsDialogs::Show
FunctionEnd

# ===================== страница: кому устанавливать ===================
Function ModeCreate
  nsDialogs::Create 1018
  Pop $0
  !insertmacro PageDark

  ${NSD_CreateLabel} 10u 8u 100%-20u 16u "Кому установить приложение?"
  Pop $1
  SetCtlColors $1 "0xFFFFFF" "${PAGE_BG}"

  ${NSD_CreateRadioButton} 10u 30u 100%-20u 15u "Для всех пользователей этого компьютера"
  Pop $ModeAll
  ${NSD_AddStyle} $ModeAll ${BS_PUSHLIKE}   # светлая кнопка-переключатель (чёрный текст читается)
  SetCtlColors $ModeAll "${PAGE_FG}" "${PAGE_BG}"

  System::Call "advapi32::GetUserName(t.r0,*i${NSIS_MAX_STRLEN})"
  ${NSD_CreateRadioButton} 10u 52u 100%-20u 15u "Только для меня ($0)"
  Pop $ModeUser
  ${NSD_AddStyle} $ModeUser ${BS_PUSHLIKE}
  SetCtlColors $ModeUser "${PAGE_FG}" "${PAGE_BG}"

  ${NSD_CreateLabel} 10u 78u 100%-20u 44u ""
  Pop $ModeInfo
  SetCtlColors $ModeInfo "${PAGE_ACCENT}" "${PAGE_BG}"

  ${NSD_OnClick} $ModeAll ModeInfoUpdate
  ${NSD_OnClick} $ModeUser ModeInfoUpdate

  ${if} $installMode == "all"
    SendMessage $ModeAll ${BM_SETCHECK} ${BST_CHECKED} 0
  ${else}
    SendMessage $ModeUser ${BM_SETCHECK} ${BST_CHECKED} 0
  ${endIf}
  Push $ModeUser
  Call ModeInfoUpdate

  nsDialogs::Show
FunctionEnd

Function ModeInfoUpdate
  Pop $1
  ${if} $installMode == "all"
    ${if} $hasPerMachineInstallation == "1"
      StrCpy $0 "Будет обновлена установка для всех пользователей:$\r$\n$perMachineInstallationFolder"
    ${else}
      StrCpy $0 "Новая установка для всех пользователей:$\r$\n$PROGRAMFILES\${APP_FILENAME}"
    ${endIf}
  ${else}
    ${if} $hasPerUserInstallation == "1"
      StrCpy $0 "Будет обновлена ваша личная установка:$\r$\n$perUserInstallationFolder"
    ${else}
      StrCpy $0 "Новая установка только для вас:$\r$\n$LOCALAPPDATA\Programs\${APP_FILENAME}"
    ${endIf}
  ${endIf}
  SendMessage $ModeInfo ${WM_SETTEXT} 0 "STR:$0"
FunctionEnd

Function ModeLeave
  SendMessage $ModeAll ${BM_GETCHECK} 0 0 $0

  ${if} $0 = ${BST_CHECKED}
    ${IfNot} ${UAC_IsAdmin}
      ShowWindow $HWNDPARENT ${SW_HIDE}
      !insertmacro UAC_RunElevated
      ${Switch} $0
        ${Case} 0
          ${If} $1 = 1
            Quit ; внешний процесс — внутренний завершил установку
          ${EndIf}
          ${Break}
        ${Case} 1223 ; пользователь отказался от UAC
          ${Break}
        ${Default}
          MessageBox mb_IconStop|mb_TopMost|mb_SetForeground "Unable to elevate, error $0"
          ${Break}
      ${EndSwitch}
      ShowWindow $HWNDPARENT ${SW_SHOW}
      BringToFront
      Abort
    ${else}
      !insertmacro setInstallModePerAllUsers
    ${endIf}
  ${else}
    !insertmacro setInstallModePerUser
  ${endIf}
FunctionEnd

# ======================= страница: папка установки =====================
Function DirCreate
  ${if} ${isUpdated}
    Abort ; при обновлении папку не спрашиваем
  ${endIf}

  nsDialogs::Create 1018
  Pop $0
  !insertmacro PageDark

  ${NSD_CreateLabel} 10u 8u 100%-20u 16u "Куда установить duopi?"
  Pop $1
  SetCtlColors $1 "0xFFFFFF" "${PAGE_BG}"

  ${NSD_CreateDirRequest} 10u 32u 100%-80u 15u "$INSTDIR"
  Pop $DirEdit
  SetCtlColors $DirEdit "${PAGE_FG}" "0x0B1122"

  ${NSD_CreateButton} 100%-66u 32u 56u 15u "Обзор..."
  Pop $1

  ${NSD_OnClick} $1 DirBrowse

  ${NSD_CreateLabel} 10u 56u 100%-20u 44u "Установка занимает около 415 МБ.$\r$\nМожно изменить папку кнопкой «Обзор...»."
  Pop $1
  SetCtlColors $1 "${PAGE_SUB}" "${PAGE_BG}"

  nsDialogs::Show
FunctionEnd

Function DirBrowse
  Pop $1
  nsDialogs::SelectFolderDialog "Выберите папку для установки" "$INSTDIR"
  Pop $0
  ${if} $0 != "error"
    ${NSD_SetText} $DirEdit $0
  ${endIf}
FunctionEnd

Function DirLeave
  ${NSD_GetText} $DirEdit $INSTDIR
  # в папке установки обязательно должно быть имя приложения
  ${StrContains} $0 "${APP_FILENAME}" $INSTDIR
  ${If} $0 == ""
    StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
  ${endIf}
FunctionEnd

# ==================== страница: завершение установки ===================
Function FinishCreate
  nsDialogs::Create 1018
  Pop $0
  !insertmacro PageDark

  Call LoadBanner
  ${NSD_CreateBitmap} 0 0 100% 61u ""
  Pop $1
  SetCtlColors $1 "${PAGE_FG}" "${PAGE_BG}"
  System::Call 'user32::LoadImageW(0, w "$PLUGINSDIR\banner.bmp", i 0, i 0, i 0, i 0x10) p .r2'
  SendMessage $1 ${STM_SETIMAGE} ${IMAGE_BITMAP} $2

  ${NSD_CreateLabel} 10u 66u 100%-20u 16u "Установка завершена!"
  Pop $1
  SetCtlColors $1 "0xFFFFFF" "${PAGE_BG}"

  ${NSD_CreateLabel} 10u 84u 100%-20u 30u "duopi успешно установлен. С Новым годом!"
  Pop $1
  SetCtlColors $1 "${PAGE_ACCENT}" "${PAGE_BG}"

  ${NSD_CreateCheckBox} 10u 114u 100%-20u 15u "Запустить duopi"
  Pop $RunBox
  ${NSD_AddStyle} $RunBox ${BS_PUSHLIKE}    # светлая кнопка-переключатель
  SetCtlColors $RunBox "${PAGE_FG}" "${PAGE_BG}"
  SendMessage $RunBox ${BM_SETCHECK} ${BST_CHECKED} 0

  nsDialogs::Show
FunctionEnd

Function FinishLeave
  SendMessage $RunBox ${BM_GETCHECK} 0 0 $0
  ${if} $0 = ${BST_CHECKED}
    ${if} ${isUpdated}
      StrCpy $1 "--updated"
    ${else}
      StrCpy $1 ""
    ${endIf}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
  ${endIf}
FunctionEnd

# ============================ инициализация ============================
# копия initMultiUser из шаблона assistedInstaller.nsh
!macro initMultiUser
  !ifdef INSTALL_MODE_PER_ALL_USERS
    !insertmacro setInstallModePerAllUsers
  !else
    ${If} ${UAC_IsInnerInstance}
    ${AndIfNot} ${UAC_IsAdmin}
      SetErrorLevel 0x666666
      Quit
    ${endIf}

    StrCpy $hasPerMachineInstallation "0"
    StrCpy $hasPerUserInstallation "0"

    ReadRegStr $perMachineInstallationFolder HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${if} $perMachineInstallationFolder != ""
      StrCpy $hasPerMachineInstallation "1"
    ${endIf}

    ReadRegStr $perUserInstallationFolder HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${if} $perUserInstallationFolder != ""
      StrCpy $hasPerUserInstallation "1"
    ${endIf}

    ${GetParameters} $R0
    ${GetOptions} $R0 "/allusers" $R1
    ${IfNot} ${Errors}
      StrCpy $hasPerMachineInstallation "1"
      StrCpy $hasPerUserInstallation "0"
    ${EndIf}

    ${GetOptions} $R0 "/currentuser" $R1
    ${IfNot} ${Errors}
      StrCpy $hasPerMachineInstallation "0"
      StrCpy $hasPerUserInstallation "1"
    ${EndIf}

    ${if} $hasPerUserInstallation == "1"
    ${andif} $hasPerMachineInstallation == "0"
      !insertmacro setInstallModePerUser
    ${elseif} $hasPerUserInstallation == "0"
      ${andif} $hasPerMachineInstallation == "1"
      !insertmacro setInstallModePerAllUsers
    ${else}
      !ifdef INSTALL_MODE_PER_ALL_USERS_DEFAULT
        !insertmacro setInstallModePerAllUsers
      !else
        !insertmacro setInstallModePerUser
      !endif
    ${endif}
  !endif
!macroend

Function .onInit
  Call setInstallSectionSpaceRequired

  SetOutPath $INSTDIR
  ${LogSet} on

  !ifmacrodef preInit
    !insertmacro preInit
  !endif

  !ifdef DISPLAY_LANG_SELECTOR
    !insertmacro MUI_LANGDLL_DISPLAY
  !endif

  !insertmacro check64BitAndSetRegView

  ${IfNot} ${UAC_IsInnerInstance}
    !insertmacro ALLOW_ONLY_ONE_INSTALLER_INSTANCE
  ${EndIf}

  !insertmacro initMultiUser

  !ifmacrodef customInit
    !insertmacro customInit
  !endif
FunctionEnd

# ======================== секция установки ============================
Section "install" INSTALL_SECTION_ID
  InitPluginsDir

  ${IfNot} ${Silent}
    SetDetailsPrint none
  ${endif}

  StrCpy $appExe "$INSTDIR\${APP_EXECUTABLE_FILENAME}"

  !insertmacro setLinkVars

  # Проверка «приложение запущено» перед установкой. Макрос
  # CHECK_APP_RUNNING вставляется РОВНО один раз — в un.checkAppRunning
  # из uninstaller.nsh (он объявляет Var /GLOBAL CmdPath: двойная вставка
  # не компилируется, а Call un.* из обычной секции NSIS запрещает).
  # Здесь — та же проверка tasklist/findstr без макроса.
  ${ifNot} ${UAC_IsInnerInstance}
    nsExec::Exec `"$SYSDIR\cmd.exe" /C tasklist /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /FO CSV /NH | "$SYSDIR\findstr.exe" /B /I /C:"\"${APP_EXECUTABLE_FILENAME}\""`
    Pop $R0
    ${if} $R0 == 0
      MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK instStop IDCANCEL instQuit
      Goto instQuit
      instQuit:
        Quit
      instStop:
        DetailPrint "$(appClosing)"
        nsExec::Exec `"$SYSDIR\cmd.exe" /C taskkill /IM "${APP_EXECUTABLE_FILENAME}" /F`
        Pop $R0
        Sleep 1000
    ${endIf}
  ${endif}

  StrCpy $keepShortcuts "false"
  !insertmacro setIsTryToKeepShortcuts
  ${if} $isTryToKeepShortcuts == "true"
    ReadRegStr $R1 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" KeepShortcuts
    ${if} $R1 == "true"
    ${andIf} ${FileExists} "$appExe"
      StrCpy $keepShortcuts "true"
    ${endIf}
  ${endif}

  !insertmacro uninstallOldVersion SHELL_CONTEXT
  !insertmacro handleUninstallResult SHELL_CONTEXT

  ${if} $installMode == "all"
    !insertmacro uninstallOldVersion HKEY_CURRENT_USER
    !insertmacro handleUninstallResult HKEY_CURRENT_USER
  ${endIf}

  SetOutPath $INSTDIR

  !ifdef UNINSTALLER_ICON
    File /oname=uninstallerIcon.ico "${UNINSTALLER_ICON}"
  !endif

  # распаковка приложения (7z → $INSTDIR)
  !insertmacro extractEmbeddedAppPackage
  # electron всегда использует appdata текущего пользователя
  ${if} $installMode == "all"
    SetShellVarContext current
  ${endif}
  !insertmacro copyFile "$EXEPATH" "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
  ${if} $installMode == "all"
    SetShellVarContext all
  ${endif}

  # деинсталлятор пишется из этого же скрипта (un-код ниже)
  WriteUninstaller "$INSTDIR\${UNINSTALL_FILENAME}"

  !insertmacro registryAddInstallInfo
  !insertmacro addStartMenuLink $keepShortcuts
  !insertmacro addDesktopLink $keepShortcuts

  ${if} ${FileExists} "$newStartMenuLink"
    StrCpy $launchLink "$newStartMenuLink"
  ${else}
    StrCpy $launchLink "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  ${endIf}

  !ifmacrodef registerFileAssociations
    !insertmacro registerFileAssociations
  !endif
SectionEnd

# размер секции для страницы прогресса — только после Section,
# иначе ${INSTALL_SECTION_ID} ещё не объявлен (warning 6000 → ошибка)
Function setInstallSectionSpaceRequired
  !insertmacro setSpaceRequired ${INSTALL_SECTION_ID}
FunctionEnd

# ====================== деинсталлятор (un-код) ========================
# однопроходная сборка: un.* код компилируется в этот же установщик,
# WriteUninstaller в секции выше записывает его в Uninstall *.exe.
# Здесь же объявлен CHECK_APP_RUNNING (единственная вставка макроса).
!macro customUnInit
  ${if} $installMode == "all"
  ${andIfNot} ${UAC_IsAdmin}
    MessageBox MB_OK|MB_ICONEXCLAMATION "Для удаления из Program Files нужны права администратора. Запустите «Uninstall duopi» от имени администратора."
    Quit
  ${endIf}
!macroend

!include "uninstaller.nsh"
