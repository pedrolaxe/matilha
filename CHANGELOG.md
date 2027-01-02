# Changelog

Todas as mudanças relevantes deste projeto ficam aqui.
O formato segue o [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e o projeto usa [versionamento semântico](https://semver.org/lang/pt-BR/).

## [Unreleased]

## [0.6.0] - 2027-01-02

### Adicionado

- Trazer uma empresa do Matilha Pro de volta para o computador, com tudo o que foi feito na nuvem, em Empresas na nuvem. O dono gera o código de volta na nuvem, em Configurações → Nuvem
- O super admin pode gerar uma senha nova para quem tem conta no computador

### Alterado

- Em Empresas na nuvem, "Voltar a usar aqui" agora se chama "Usar a cópia antiga"
- Ao levar ou trazer uma empresa, os pedidos de aprovação em aberto chegam encerrados: é preciso pedir de novo ao agente

## [0.5.0] - 2027-01-01

### Adicionado

- O super admin pode excluir uma empresa suspensa, com tudo o que é dela, no painel de empresas

### Alterado

- No ícone perto do relógio, "Usar a Matilha da nuvem" só aparece quando uma empresa deste computador está no Pro
- Ao abrir o app do Windows, o Nico corre na tela com o logo e o nome da Matilha
- Fechar a janela do app agora pede confirmação: dá para desligar tudo ou deixar a Matilha em segundo plano. Ao desligar, uma tela de espera fica até o banco e a aplicação fecharem direito

### Corrigido

- Fechar o app enquanto ele ainda abria podia interromper o banco no meio da preparação
- Ao fechar com algo em andamento, a API perdia o banco antes de terminar e às vezes demorava 8 segundos para sair

## [0.4.0] - 2027-01-01

### Adicionado

- App do Windows mostra um alerta quando há uma versão nova: dá para baixar ali mesmo, ver o andamento e reiniciar para aplicar. O aviso também fica no menu, em Configurações → Aplicativo e no ícone perto do relógio
- Quem usa a Matilha na nuvem recebe a versão nova já baixada: é só reiniciar para aplicar
- Antes de uma versão nova mexer no banco, o app guarda um backup à parte (`antes-de-atualizar-*`, os 5 últimos)

### Alterado

- O instalador pede para o app se fechar sozinho antes de atualizar por cima, em vez de encerrá-lo à força

### Segurança

- Se a nuvem não disser se a empresa chegou, ela continua parada neste computador, em vez de poder funcionar nos dois lugares
- O log do app não guarda mais o endereço da página que não abriu, que podia ser um link de convite

## [0.3.0] - 2027-01-01

### Adicionado

- Configurações → Pro: com um código de ativação, leva uma empresa deste computador para a nuvem, e cada pessoa recebe um link para entrar
- Página "Empresas na nuvem", no painel do super admin: abrir, gerar os links de entrada de novo ou voltar a usar a cópia deste computador
- O app do Windows abre a empresa da nuvem na própria janela; o ícone perto do relógio troca entre a nuvem e este computador

### Corrigido

- Empresa suspensa não roda mais rotinas nem aceita webhooks
- Uma rotina com horário inválido não impede mais as outras de entrar na agenda

## [0.2.3] - 2027-01-01

### Adicionado

- Backup diário do app do Windows, na pasta `%APPDATA%\Matilha\db`: guarda os 30 mais recentes e avisa se falhar
- O app do Windows aceita a pasta de planos do Harness, configurada no `config.json` dele

## [0.2.2] - 2027-01-01

### Segurança

- O app do Windows só envia o login depois de confirmar que a API é dele, e não outro programa na mesma porta

## [0.2.1] - 2027-01-01

### Corrigido

- Janela preta de terminal que abria junto com o app no Windows

## [0.2.0] - 2027-01-01

### Adicionado

- App para Windows, em teste: instala só para o usuário, sem pedir administrador, e roda sem terminal
- Assistente na primeira abertura do app, que cria a conta de super admin e a empresa e já entra
- Ícone perto do relógio: fechar a janela deixa a Matilha ligada, para as rotinas continuarem
- Configurações → Aplicativo, com "Iniciar com o Windows" e a versão instalada (só dentro do app)

### Corrigido

- Barra de rolagem que aparecia ao lado das abas das Configurações no Windows

## [0.1.0] - 2027-01-01

Primeira versão numerada, com o que já existia.

### Adicionado

- Canais, threads, menções, reações, busca e notificações em tempo real
- Agentes de IA pelo OpenRouter, com ferramentas, aprovação de ações, memórias e resumo das conversas longas
- Rotinas em agenda semanal e gatilhos por webhook
- Avaliação dos agentes com casos reais e um modelo como juiz
- Integrações com Jira, Azure DevOps, Sentry e Harness
- Várias empresas no mesmo sistema, com convites, papéis e painel do super admin
- Página de uso, com tokens, custo e orçamento do mês
- Temas escuro e claro, e o Nico como mascote
- Postgres embutido no Windows, sem Docker nem Redis
- Exportar e importar o banco pelas Configurações, e backup diário
