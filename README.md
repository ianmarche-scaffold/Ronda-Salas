# 🛫 Ronda de Salas

Checklist diário de verificação das salas de reunião do escritório, com relatório pronto para compartilhar no WhatsApp. Feito para ser usado direto do celular, sala por sala, enquanto você faz a ronda.

## Funcionalidades

- Salas organizadas por andar
- Status padrão: **Tudo certo** ✅ / **Sala ocupada** 🟡 / **Cabos desorganizados** 🔌❌. No **Auditório**, a terceira opção é **Equipamentos ligados** 🔴 (câmeras, projetores, TVs, microfones e PC).
- Cabos desorganizados e equipamentos ligados entram na contagem de problemas do relatório
- Campo de observação opcional para detalhar problemas fora do padrão
- Horário registrado automaticamente ao marcar uma sala
- Histórico dos últimos 7 dias
- Relatório com um clique para copiar e colar no WhatsApp
- **Envio direto para WhatsApp e Discord a partir do relatório**
- Rodapé do relatório com **Copiar relatório**, **WhatsApp** e **Discord**
- **Painel** de acompanhamento (ícone de gráfico no cabeçalho): ranking de problemas, evolução e regularidade da ronda
- **Foto por sala** (opcional em todas; obrigatória com aviso em Sydney, Barcelona e Tóquio), enviada como anexo no Discord
- **Instalável como app (PWA)**, com suporte offline básico
- Login com Google e rondas compartilhadas pelo Firestore, com cache offline
- Sem instalação obrigatória — também funciona direto no navegador do celular

## Salas

| Andar | Continente | Salas |
|---|---|---|
| Térreo | África | Nairóbi, Acra, Cairo |
| 1º andar | Oceania | Adelaide, Sydney |
| 2º andar | Europa | Barcelona, Berlim, Londres, Roma |
| 3º andar | — | Auditório, Sala Podcast |
| 4º andar | Ásia | Pequim, Seul, Tóquio |

**Total: 14 salas em 5 andares.** A Sala Podcast usa os status padrão.

## Como usar

1. Abra o link do site no navegador do celular e entre com sua conta Google autorizada.
2. Toque na aba do andar e marque o status de cada sala conforme for passando.
3. Ao final da ronda, toque em **Relatório**, revise o texto e use os botões do rodapé: **Copiar relatório**, **WhatsApp** ou **Discord**. Para fechar, use o **X** no topo do modal ou toque fora dele. Os botões ficam desativados enquanto o relatório carrega.
4. Cole no WhatsApp para o Head de Infraestrutura (ou use o envio direto).

> **Instalar como app:** no Android/Chrome, o aviso de instalação pode não aparecer automaticamente; nesse caso, use o menu ⋮ → "Instalar app" / "Adicionar à tela inicial". No iOS/Safari, use _Compartilhar_ (ícone ⬆️) → _Adicionar à Tela de Início_. Após instalado, o app funciona offline (as páginas são carregadas do cache quando não houver rede).

## Configuração

### Firebase: projeto, login e dados

1. No [console do Firebase](https://console.firebase.google.com/), crie ou selecione um projeto e registre um app **Web**.
2. Em **Configurações do projeto → Seus apps**, copie a configuração Web e preencha os seis campos de `firebase-config.js`, substituindo os valores `COLE_AQUI`: `apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId` e `appId`.
3. Em **Authentication → Sign-in method**, habilite o provedor **Google** e configure o e-mail de suporte. Não é necessário habilitar e-mail/senha.
4. Em **Authentication → Settings → Authorized domains**, adicione o domínio publicado (por exemplo, `seu-usuario.github.io`, sem o caminho do repositório) e `localhost` para testes locais.
5. Crie o banco **Cloud Firestore** e publique as regras abaixo em **Firestore Database → Rules**, substituindo o e-mail de exemplo pelas pessoas autorizadas.

O objeto de configuração do Firebase é **público** e pode ficar no repositório. A segurança dos dados vem do login e das **regras do Firestore**, não de esconder a `apiKey`.

```text
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function allowedUser() {
      return request.auth != null
        && request.auth.token.email_verified == true
        && request.auth.token.email in [
             'pessoa1@scaffoldeducation.com.br',
             'pessoa2@scaffoldeducation.com.br'
           ];
    }

    match /rondas/{day} {
      allow read: if allowedUser();
      allow write: if allowedUser()
        && day.matches('[0-9]{4}-[0-9]{2}-[0-9]{2}');
    }
  }
}
```

O acesso é controlado pela **lista de e-mails nas regras**. Para liberar alguém novo, edite essa lista no console do Firebase e publique as regras novamente. Use apenas contas `@scaffoldeducation.com.br`. O filtro de domínio na tela de login é uma ajuda de interface; ele não substitui as regras.

As rondas ficam na coleção `rondas`, em documentos com ID `AAAA-MM-DD`, contendo `{ rooms, updatedAt }`. Cada alteração grava apenas a sala modificada, com merge. **Todos os dias permanecem na nuvem**; somente a lista exibida no relatório é limitada a 7 dias, incluindo o dia atual.

A sessão fica persistida pelo SDK. Após um primeiro acesso autenticado e o carregamento dos dados, o cache do Firestore permite consultar dados já disponíveis e enfileirar alterações sem rede, inclusive entre abas. As alterações são sincronizadas quando a conexão volta. Os dados são recarregados ao abrir o app e ao voltar para a aba; não há atualização em tempo real nesta etapa. Para sair, abra a engrenagem e toque em **Sair**.

### Painel

O ícone de gráfico no cabeçalho abre o **Painel**, com filtro de **7, 30 (padrão) ou 90 dias** (de hoje para trás).

- **Ranking de problemas:** salas com mais dias de *cabos desorganizados* ou *equipamentos ligados* no período, com barras proporcionais. A cor vai do âmbar (poucos) ao vermelho (o maior valor). As salas sem problemas aparecem numa linha separada.
- **Evolução:** número de problemas por dia (7 dias) ou por semana de segunda a domingo (30 e 90 dias), com o intervalo de cada semana no rótulo (ex.: 02/11 a 08/11). Mesma escala de cor do ranking.
- **Regularidade da ronda:** rondas feitas sobre os dias úteis do período (segunda a sexta; feriados não são descontados); **tudo certo**, a porcentagem das salas verificadas sem problema (salas ocupadas não entram na conta); **dias sem problemas**, rondas do período sem nenhum problema e a sequência atual de rondas limpas; e o horário médio de início (primeira sala marcada no dia), com o mais cedo e o mais tarde.

Ao abrir, o Painel faz **uma única consulta** com os 90 dias mais recentes da coleção `rondas` (até 90 leituras do Firestore, dentro da cota gratuita) e não lê as fotos. Trocar o período só recalcula, sem nova leitura. Não é preciso configurar nada no console: as regras e o índice atuais já cobrem a consulta.

### Fotos das salas

- Cada sala tem o botão **Foto**, que abre a câmera do celular. Há uma foto por sala e por dia; uma nova foto substitui a anterior, e o **×** na miniatura remove.
- A foto é comprimida no próprio aparelho (JPEG, lado maior de até 1280 px, abaixo de 400 KB) e salva no Firestore em `rondas/AAAA-MM-DD/fotos/{sala}`, no formato `{ dataUrl, updatedAt }`. Não usamos o Firebase Storage porque ele exige o plano pago (Blaze).
- **Sydney, Barcelona e Tóquio** mostram o selo "Foto obrigatória", exceto quando marcadas como **Sala ocupada**. Ao enviar ao Discord sem essas fotos, o app avisa e pede confirmação; não bloqueia. Copiar e WhatsApp continuam só com texto e não avisam.
- No Discord, cada foto aparece num cartão (embed) com o **nome da sala**, o **status** e o **horário** (e, numa segunda linha, a **observação** da sala, quando houver; observações acima de 1000 caracteres são cortadas com "…"), logo abaixo do texto do relatório (até 10 por mensagem; acima disso, o restante segue em mensagens seguintes).
- **Retenção:** fotos com mais de 30 dias são esvaziadas automaticamente (`dataUrl: null`) quando o app é aberto com conexão. O texto da ronda continua guardado para sempre.

As regras de `rondas/{day}` **não valem para subcoleções**. Para as fotos funcionarem, adicione dentro de `match /databases/{database}/documents`, logo abaixo do bloco de `rondas`:

```text
    match /rondas/{day}/fotos/{room} {
      allow read: if allowedUser();
      allow write: if allowedUser()
        && day.matches('[0-9]{4}-[0-9]{2}-[0-9]{2}');
    }
```

Os registros antigos `day:AAAA-MM-DD` do `localStorage` são preservados, mas não são lidos, migrados ou apagados por esta versão. O webhook do Discord continua exclusivamente no `localStorage` e nunca é enviado ao Firestore.

### Testar localmente

O login com Google não funciona abrindo `index.html` diretamente por `file://`. Na raiz do repositório, inicie um servidor:

```bash
python3 -m http.server 8000
```

Abra **http://localhost:8000** e confirme que `localhost` está nos domínios autorizados do Firebase.

### Regerar o bundle do Firebase

O GitHub Pages publica arquivos estáticos: **não há npm nem build no deploy**. O navegador carrega, nesta ordem, `firebase-config.js`, `vendor/firebase-bundle.js` e `app.js`. `firebase-entry.js` é apenas a entrada usada para gerar o bundle.

Quando precisar atualizar o SDK, execute os comandos abaixo **a partir da raiz do repositório**. Eles criam uma pasta temporária fora do repo, instalam as ferramentas nessa pasta e copiam somente o bundle gerado de volta:

```bash
RONDA_REPO="$(pwd)"
RONDA_BUNDLE_TMP="$(mktemp -d)"
cp "$RONDA_REPO/firebase-entry.js" "$RONDA_BUNDLE_TMP/firebase-entry.js"
mkdir -p "$RONDA_BUNDLE_TMP/vendor"
cd "$RONDA_BUNDLE_TMP"
npm install firebase esbuild
npx esbuild firebase-entry.js --bundle --minify --format=iife --outfile=vendor/firebase-bundle.js
cp vendor/firebase-bundle.js "$RONDA_REPO/vendor/firebase-bundle.js"
cd "$RONDA_REPO"
```

Mantenha o bundle gerado no repositório e atualize a versão do cache em `service-worker.js` ao publicar uma atualização. Não copie `node_modules`, `package.json` ou arquivos de lock da pasta temporária para o fluxo de deploy.

### Webhook do Discord

O botão **Enviar no Discord** usa uma Webhook URL que você mesmo configura:

1. Toque no ⚙️ **ícone de engrenagem** no cabeçalho do app.
2. Cole a URL do Webhook do seu canal do Discord (obtida em _Configurações do servidor → Integrações → Webhooks_).
3. Clique em **Salvar**. O app só aceita URLs de webhook do Discord (`https://discord.com/api/webhooks/...`; também `discordapp.com`, `ptb.discord.com` e `canary.discord.com`). A URL fica salva **somente no `localStorage` deste aparelho** e é usada apenas como destino do envio ao Discord — ela não é sincronizada com o Firebase nem deve ser adicionada ao código-fonte (o repositório é público).

> **Segurança:** nunca cole a Webhook URL diretamente no código. Qualquer pessoa com acesso ao webhook pode enviar mensagens ao seu canal.

## Tecnologia

HTML, CSS e JavaScript puro, sem frameworks nem build no deploy. O código está separado em `index.html` (estrutura), `style.css` (estilos) e `app.js` (lógica). Firebase Auth fornece o login com Google; o Firestore compartilha as rondas entre usuários autorizados e mantém um cache local persistente para uso offline. O SDK modular é servido pelo bundle local `vendor/firebase-bundle.js`.

## Licença

Uso interno.
