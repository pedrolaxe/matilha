; Com o customCheckAppRunning definido, o modelo do electron-builder deixa de incluir estes dois, que o resto dele usa.
!include "getProcessInfo.nsh"
Var pid

; Aberto, o Windows não deixa gravar no .exe: serve para saber se o app (ou o banco dele) ainda está ligado.
!macro matilhaIsOpen _FILE _YES
  ${if} ${FileExists} "${_FILE}"
    ClearErrors
    FileOpen $R8 "${_FILE}" a
    ${if} ${Errors}
      StrCpy ${_YES} 1
    ${else}
      FileClose $R8
    ${endIf}
  ${endIf}
!macroend

; Antes de trocar os arquivos, pede ao app para se fechar: ele espera os agentes e desliga o banco direito.
; Se ele não atender em 25 s (ou for de uma versão que não conhece o pedido), vale o modo padrão, que encerra à força.
!macro customCheckAppRunning
  StrCpy $R7 0
  ${do}
    StrCpy $R9 0
    !insertmacro matilhaIsOpen "$INSTDIR\${APP_EXECUTABLE_FILENAME}" $R9
    !insertmacro matilhaIsOpen "$INSTDIR\resources\server.asar.unpacked\node_modules\@embedded-postgres\windows-x64\native\bin\postgres.exe" $R9
    ${if} $R9 == 0
      ${break}
    ${endIf}
    ${if} $R7 == 0
      Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --quit'
    ${endIf}
    Sleep 500
    IntOp $R7 $R7 + 1
  ${loopUntil} $R7 >= 50
  !insertmacro IS_POWERSHELL_AVAILABLE
  !insertmacro _CHECK_APP_RUNNING
!macroend

; Ao desinstalar (não ao atualizar), tira o "Iniciar com o Windows". Os dados em ~/.matilha/app ficam.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "app.matilha.desktop"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "app.matilha.desktop"
  ${endIf}
!macroend
