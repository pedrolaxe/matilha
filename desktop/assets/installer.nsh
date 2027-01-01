; Ao desinstalar (não ao atualizar), tira o "Iniciar com o Windows". Os dados em ~/.matilha/app ficam.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "app.matilha.desktop"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "app.matilha.desktop"
  ${endIf}
!macroend
