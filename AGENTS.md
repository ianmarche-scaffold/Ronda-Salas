# AGENTS.md — Ronda de Salas

Instruções fixas para agentes de código (Codex). Leia antes de qualquer tarefa.
Idioma: converse e documente em **português do Brasil**. Textos da interface também em português.

## Projeto

App de checklist da ronda diária das salas de reunião, usado pelo celular. Gera um relatório que é enviado por WhatsApp e por webhook do Discord. É um **PWA** hospedado no **GitHub Pages**, com **login Google + Firestore (Firebase)**.

- Stack: HTML, CSS e JavaScript puros. **Sem framework, sem TypeScript, sem Tailwind e sem etapa de build no deploy.** Não proponha migrar a stack.
- Hospedagem estática: tudo deve funcionar servido por `python3 -m http.server 8000` e no GitHub Pages (subcaminho `/Ronda-Salas/`). Use **caminhos relativos** (`./arquivo`), nunca começando com `/`.
- Arquivos: `index.html`, `style.css`, `app.js` (IIFE), `firebase-config.js`, `firebase-entry.js`, `vendor/firebase-bundle.js`, `service-worker.js`, `manifest.json`, `icons/`, `README.md`.

## Regras obrigatórias

### Git
- **Nunca faça `git commit`, `git push`, `git reset`, `git rebase` nem reescreva o histórico.** Eu faço os commits. Ao terminar, mostre `git status` e o diff.
- Não crie nem commite `PROJETO.md`, `node_modules/`, `package.json` ou `package-lock.json` neste repositório.
- Altere só os arquivos que a tarefa pede. Se precisar tocar em outro, avise antes e explique o motivo.

### Segredos
- **Nunca escreva uma URL de webhook do Discord no código, no README ou em exemplos.** Ela vive só no `localStorage` do navegador (chave `discordWebhookUrl`), configurada pela engrenagem do app. Em documentação, use o placeholder `https://discord.com/api/webhooks/...`.
- Nunca grave o webhook, tokens ou e-mails de pessoas no Firestore, no código ou no README.
- O `firebase-config.js` é público por natureza (a segurança vem do login e das regras do Firestore). Não o trate como segredo, mas também não invente valores.

### Firebase
- O SDK é um **bundle local** (`vendor/firebase-bundle.js`, global `window.RondaFirebase`). **Não rode npm/esbuild neste repositório e não edite o bundle.** Use somente as funções já expostas em `firebase-entry.js`. Se a tarefa exigir uma função que não está exposta (por exemplo `deleteDoc`), **pare e me avise** em vez de trocar por CDN ou improvisar.
- Login: `signInWithPopup` com Google. Não use `signInWithRedirect`. Não implemente e-mail/senha a menos que eu peça explicitamente (é o plano B caso o popup falhe no PWA instalado).
- Nunca deslogar o usuário por falha de rede ou por estar offline.
- Modelo atual: coleção `rondas`, um documento por dia `AAAA-MM-DD` com `{ rooms: { [roomId]: { status, note, time } }, updatedAt }`. Gravar por sala com `setDoc(..., { merge: true })`. Não use `onSnapshot` sem eu pedir.
- Se a tarefa criar consulta, coleção ou subcoleção nova, **liste o que precisa ser feito manualmente no console do Firebase** (regras do Firestore para a nova coleção, índices). As regras de um documento pai não valem para subcoleções.

### Service worker e PWA
- Estratégia: **network-first** para `index.html`, `style.css`, `app.js` e demais arquivos do app; cache-first só para os ícones.
- Sempre que adicionar, remover ou renomear arquivos do app, atualize a lista de pré-cache **e suba o `CACHE_NAME`** (`ronda-salas-vN`). A limpeza de caches antigos só pode apagar nomes que comecem com `ronda-salas-`.
- Requisições cross-origin (Firebase, Discord, WhatsApp) e não-GET ficam fora da interceptação.
- Só cacheie respostas com `response.ok`.

### Texto e emojis
- Arquivos em **UTF-8**; `<meta charset="UTF-8">` deve ser a primeira tag do `<head>`.
- Emojis que vão para o relatório (WhatsApp/Discord) são montados com `String.fromCodePoint(...)`, nunca digitados literalmente no JS. Já houve corrupção de emojis ("�").
- Ícones de interface: SVG inline. Não adicione fontes de ícones nem bibliotecas externas.

### Interface
- Mobile first, validar em 360px de largura, sem rolagem horizontal. Área de toque mínima de 44x44px.
- Reaproveite as variáveis de `:root` em `style.css` (`--bg`, `--panel`, `--ink`, `--accent`, `--ok`, `--warn`, `--occupied` etc.). Não introduza cores novas, exceto as cores oficiais de marca do WhatsApp (#25D366) e do Discord (#5865F2).
- Respeite `prefers-reduced-motion`.
- Feedback ao usuário com o `showToast` existente. Evite `alert`, `confirm` e `prompt` nativos; use o padrão de modal já existente.
- Tema visual: "painel de aeroporto" (fundo escuro, acento âmbar, Space Grotesk + IBM Plex Mono). Mantenha a identidade.

## Domínio

- Status por sala são **mutuamente exclusivos**; tocar de novo no mesmo status desmarca. Severidade: `ok` (verde) → `occupied` (âmbar) → problema (vermelho: `warn` ou `equip`).
- Cada sala em `ROOMS` define seus status em `statuses` (padrão `['ok','occupied','warn']`). O Auditório usa `['ok','occupied','equip']` ("Equipamentos ligados"), porque lá não há cabos, e sim câmeras, projetores, TVs, microfones e PC.
- Ícones do relatório: `ok` ✅, `occupied` 🟡, `warn` 🔌❌, `equip` 🔴 (sempre via `String.fromCodePoint`). Não use ⚠️, que é amarelo e conflita com o 🟡.
- Relatório agrupado por andar, com status, observação opcional e horário. O contador "com problema" soma `warn` + `equip`.
- Cada andar é um continente e as salas têm nomes de cidades. Alterações na lista de salas devem refletir também no README.
- Não migre nem apague dados antigos do `localStorage` sem eu pedir. A chave `discordWebhookUrl` permanece exclusivamente no `localStorage`.

## Forma de trabalhar

1. Mudança mínima e focada. Não refatore, não renomeie e não "melhore" código fora do escopo da tarefa. Não altere a lógica de armazenamento, status ou relatório se a tarefa não pedir.
2. Se faltar contexto ou houver mais de uma interpretação razoável, **pergunte antes de implementar**.
3. Ao terminar:
   - rode `node --check` em cada arquivo JS alterado;
   - atualize o `README.md` quando a mudança afetar funcionalidades, configuração ou uso;
   - mostre o diff e liste o que eu preciso fazer manualmente (console do Firebase, regras, testes no celular);
   - **não faça commit**.
4. Para testar: `python3 -m http.server 8000` e abra `http://localhost:8000`. O login Google não funciona abrindo `index.html` direto (`file://`). Lembre que o `localhost` grava no mesmo Firestore da produção.
5. Se a tarefa for só de leitura, análise ou revisão, **não altere nenhum arquivo**.
6. O sandbox pode estar sem acesso à rede. Se algo depender de rede e falhar, pare e me explique o que preciso rodar na minha máquina.
