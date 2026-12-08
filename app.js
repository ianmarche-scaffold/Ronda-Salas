(function(){
  "use strict";

  const ROOMS = [
    {id:'nairobi',  name:'Nairóbi',  floor:'Térreo',   statuses:['ok','occupied','warn']},
    {id:'acra',     name:'Acra',     floor:'Térreo',   statuses:['ok','occupied','warn']},
    {id:'cairo',    name:'Cairo',    floor:'Térreo',   statuses:['ok','occupied','warn']},
    {id:'adelaide', name:'Adelaide', floor:'1º andar', statuses:['ok','occupied','warn']},
    {id:'sydney',   name:'Sydney',   floor:'1º andar', statuses:['ok','occupied','warn'], photoRequired:true},
    {id:'barcelona',name:'Barcelona',floor:'2º andar',statuses:['ok','occupied','warn'], photoRequired:true},
    {id:'berlim',   name:'Berlim',   floor:'2º andar', statuses:['ok','occupied','warn']},
    {id:'londres',  name:'Londres',  floor:'2º andar', statuses:['ok','occupied','warn']},
    {id:'roma',     name:'Roma',     floor:'2º andar', statuses:['ok','occupied','warn']},
    {id:'auditorio',name:'Auditório',floor:'3º andar',statuses:['ok','occupied','equip']},
    {id:'podcast',  name:'Sala Podcast',floor:'3º andar',statuses:['ok','occupied','warn']},
    {id:'pequim',   name:'Pequim',   floor:'4º andar', statuses:['ok','occupied','warn']},
    {id:'seul',     name:'Seul',     floor:'4º andar', statuses:['ok','occupied','warn']},
    {id:'toquio',   name:'Tóquio',   floor:'4º andar', statuses:['ok','occupied','warn'], photoRequired:true},
  ];
  const FLOORS = ['Térreo','1º andar','2º andar','3º andar','4º andar'];
  const STATUS_LABELS = {
    ok: 'Tudo certo',
    occupied: 'Sala Ocupada',
    warn: 'Cabos desorganizados',
    equip: 'Equipamentos ligados',
  };
  // Fotos: comprimidas no aparelho e guardadas em rondas/AAAA-MM-DD/fotos/{roomId}.
  const PHOTO_MAX_BYTES = 400 * 1024;
  const PHOTO_MAX_SIDE = 1280;
  const PHOTO_RETENTION_DAYS = 30;
  const PHOTO_CLEANUP_KEY = 'fotosLimpezaAte';
  const WEEKDAYS = ['dom','seg','ter','qua','qui','sex','sáb'];

  const state = {
    date: todayKey(),
    checkins: {},   // { roomId: {status:'ok'|'occupied'|'warn'|'equip', note:'', time:'HH:MM'} }
    photos: {},     // { roomId: dataUrl } do dia atual
    activeFloor: FLOORS[0],
    loading: true,
    user: null,
  };

  const firebase = window.RondaFirebase;
  let auth = null;
  let db = null;
  let googleProvider = null;
  let sessionVersion = 0;
  let refreshVersion = 0;
  let editVersion = 0;
  let photoVersion = 0;

  function todayKey(d){
    const dt = d || new Date();
    return dt.toLocaleDateString('en-CA'); // YYYY-MM-DD, local time
  }

  function formatHeaderDate(dateStr){
    const [y,m,d] = dateStr.split('-');
    return `${d}/${m}`;
  }

  function formatChipLabel(dateStr, todayStr){
    if(dateStr === todayStr) return 'Hoje';
    const dt = new Date(dateStr+'T12:00:00');
    const yestDt = new Date(todayStr+'T12:00:00');
    yestDt.setDate(yestDt.getDate()-1);
    if(dateStr === todayKey(yestDt)) return 'Ontem';
    return WEEKDAYS[dt.getDay()] + ' ' + dateStr.slice(8,10) + '/' + dateStr.slice(5,7);
  }

  function addDays(dateStr, days){
    const dt = new Date(dateStr+'T12:00:00');
    dt.setDate(dt.getDate()+days);
    return todayKey(dt);
  }

  function nowTime(){
    return new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});
  }

  // ---------- storage (Firestore com cache offline do SDK) ----------
  async function loadDay(dateStr){
    if(!state.user || !db) return {};
    const session = sessionVersion;
    try{
      const snapshot = await firebase.getDoc(firebase.doc(db, 'rondas', dateStr));
      if(session !== sessionVersion) return {};
      return snapshot.exists() ? (snapshot.data().rooms || {}) : {};
    }catch(e){
      console.error('[Firestore]', e.code, e.message, e);
      if(session !== sessionVersion) return {};
      showToast('Não foi possível carregar a ronda. Verifique sua conexão e seu acesso.');
      return dateStr === state.date ? state.checkins : {};
    }
  }

  async function saveDay(dateStr, roomId, entry){
    if(!state.user || !db) return;
    const session = sessionVersion;
    editVersion++;
    try{
      // A UI continua disponível enquanto o SDK aguarda a sincronização offline.
      await firebase.setDoc(firebase.doc(db, 'rondas', dateStr), {
        rooms: { [roomId]: { ...entry } },
        updatedAt: firebase.serverTimestamp(),
      }, { merge: true });
    }catch(e){
      console.error('[Firestore]', e.code, e.message, e);
      if(session === sessionVersion){
        showToast('Não foi possível salvar a sala. Verifique sua conexão e seu acesso.');
      }
    }
  }

  async function loadPhotos(dateStr){
    if(!state.user || !db) return {};
    const session = sessionVersion;
    try{
      const snapshot = await firebase.getDocs(firebase.collection(db, 'rondas', dateStr, 'fotos'));
      if(session !== sessionVersion) return {};
      const photos = {};
      snapshot.docs.forEach(photo => {
        const dataUrl = photo.data().dataUrl;
        if(typeof dataUrl === 'string' && dataUrl.startsWith('data:image/')) photos[photo.id] = dataUrl;
      });
      return photos;
    }catch(e){
      console.error('[Firestore]', e.code, e.message, e);
      if(session === sessionVersion){
        showToast(`Não foi possível carregar as fotos (${e.code || 'erro-desconhecido'}).`);
      }
      return dateStr === state.date ? state.photos : {};
    }
  }

  async function savePhoto(dateStr, roomId, dataUrl){
    if(!state.user || !db) return;
    const session = sessionVersion;
    try{
      // dataUrl null = foto removida (o bundle não expõe deleteDoc).
      await firebase.setDoc(firebase.doc(db, 'rondas', dateStr, 'fotos', roomId), {
        dataUrl: dataUrl,
        updatedAt: firebase.serverTimestamp(),
      });
    }catch(e){
      console.error('[Firestore]', e.code, e.message, e);
      if(session === sessionVersion){
        showToast(`Não foi possível salvar a foto (${e.code || 'erro-desconhecido'}).`);
      }
    }
  }

  // Esvazia as fotos com mais de PHOTO_RETENTION_DAYS dias. O texto da ronda é mantido.
  // Cada aparelho guarda até que dia já limpou, para não reler dias antigos todo dia.
  async function cleanupOldPhotos(){
    if(!state.user || !db || !navigator.onLine) return;
    const session = sessionVersion;
    const cutoff = addDays(todayKey(), -(PHOTO_RETENTION_DAYS + 1));
    let done = null;
    try{ done = localStorage.getItem(PHOTO_CLEANUP_KEY); }catch(e){}
    if(!done || !/^\d{4}-\d{2}-\d{2}$/.test(done)) done = addDays(cutoff, -60);
    try{
      for(let day = addDays(done, 1); day <= cutoff; day = addDays(day, 1)){
        if(session !== sessionVersion || !navigator.onLine) return;
        const snapshot = await firebase.getDocs(firebase.collection(db, 'rondas', day, 'fotos'));
        for(const photo of snapshot.docs){
          if(photo.data().dataUrl){
            await firebase.setDoc(firebase.doc(db, 'rondas', day, 'fotos', photo.id), {
              dataUrl: null,
              updatedAt: firebase.serverTimestamp(),
            });
          }
        }
        try{ localStorage.setItem(PHOTO_CLEANUP_KEY, day); }catch(e){}
      }
    }catch(e){
      // Silencioso para o usuário: tenta de novo no próximo acesso.
      console.error('[Firestore]', e.code, e.message, e);
    }
  }

  async function listRecentDays(){
    if(!state.user || !db) return [state.date];
    const session = sessionVersion;
    try{
      const recentDays = firebase.query(
        firebase.collection(db, 'rondas'),
        firebase.orderBy(firebase.documentId(), 'desc'),
        firebase.limit(7)
      );
      const snapshot = await firebase.getDocs(recentDays);
      if(session !== sessionVersion) return [state.date];
      const days = snapshot.docs.map(day => day.id);
      const set = new Set(days);
      set.add(state.date);
      return Array.from(set).sort().reverse().slice(0,7);
    }catch(e){
      console.error('[Firestore]', e.code, e.message, e);
      if(session === sessionVersion){
        showToast(`Não foi possível carregar o histórico (${e.code || 'erro-desconhecido'}).`);
      }
      return [state.date];
    }
  }

  async function refreshDay(){
    if(!state.user || !db) return;
    const session = sessionVersion;
    const refresh = ++refreshVersion;
    const edits = editVersion;
    const photoEdits = photoVersion;
    const date = todayKey();
    const [checkins, photos] = await Promise.all([loadDay(date), loadPhotos(date)]);
    // Leituras antigas não devem substituir uma nova sessão ou uma edição local.
    if(session !== sessionVersion || refresh !== refreshVersion) return;
    if(photoEdits === photoVersion) state.photos = photos;
    if(edits !== editVersion) return;
    state.date = date;
    state.checkins = checkins;
    document.getElementById('headerDate').textContent = formatHeaderDate(state.date);
    renderRooms();
    if(document.getElementById('modalOverlay').classList.contains('open')){
      await showReportFor(currentReportDate || state.date);
    }
  }

  // ---------- Google Auth ----------
  function showLogin(){
    state.user = null;
    state.checkins = {};
    state.photos = {};
    state.loading = true;
    document.getElementById('appContent').inert = true;
    document.getElementById('loginOverlay').classList.add('open');
    document.getElementById('accountEmail').textContent = '';
    document.getElementById('roomList').innerHTML = '';
    document.getElementById('reportText').textContent = '';
    document.getElementById('headerSub').textContent = 'entre para iniciar a ronda';
    closeReport();
    closeWebhookModal();
    closePanel();
    renderProgress();
  }

  async function handleAuthStateChanged(user){
    const session = ++sessionVersion;
    refreshVersion++;
    showLogin();
    if(!user) return;
    if(!(user.email || '').toLowerCase().endsWith('@scaffoldeducation.com.br')){
      try{
        await firebase.signOut(auth);
      }catch(e){
        console.error('[Firestore]', e.code, e.message, e);
        showToast('Não foi possível encerrar a sessão. Tente entrar novamente.');
        return;
      }
      showToast('Use uma conta @scaffoldeducation.com.br para entrar.');
      return;
    }
    state.user = user;
    document.getElementById('accountEmail').textContent = user.email;
    document.getElementById('headerSub').textContent = 'carregando…';
    await refreshDay();
    if(session !== sessionVersion) return;
    state.loading = false;
    document.getElementById('appContent').inert = false;
    document.getElementById('loginOverlay').classList.remove('open');
    document.getElementById('headerSub').textContent = 'toque numa sala para registrar a verificação';
    document.getElementById('openReportBtn').focus();
    cleanupOldPhotos();
  }

  function showAuthError(error){
    const messages = {
      'auth/popup-blocked': 'O navegador bloqueou a janela de login. Permita pop-ups para este site.',
      'auth/popup-closed-by-user': 'A janela de login foi fechada. Tente novamente quando quiser.',
      'auth/network-request-failed': 'Falha de rede ao entrar. Verifique sua conexão e tente novamente.',
      'auth/unauthorized-domain': 'Este endereço ainda não foi autorizado para login. Avise o responsável pelo app.',
    };
    showToast(messages[error.code] || 'Não foi possível entrar com Google. Tente novamente.');
  }

  async function signInGoogle(){
    if(!auth) return;
    const button = document.getElementById('loginGoogleBtn');
    button.disabled = true;
    try{
      await firebase.signInWithPopup(auth, googleProvider);
    }catch(error){
      console.error('[Firestore]', error.code, error.message, error);
      showAuthError(error);
    }finally{
      button.disabled = false;
    }
  }

  async function signOutUser(){
    if(!auth) return;
    const button = document.getElementById('signOutBtn');
    button.disabled = true;
    try{
      await firebase.signOut(auth);
    }catch(e){
      console.error('[Firestore]', e.code, e.message, e);
      showToast('Não foi possível sair. Tente novamente.');
    }finally{
      button.disabled = false;
    }
  }

  function initializeFirebase(){
    const button = document.getElementById('loginGoogleBtn');
    const config = window.FIREBASE_CONFIG;
    const fields = ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId'];
    if(!config || fields.some(field => !config[field] || config[field] === 'COLE_AQUI')){
      document.getElementById('loginMessage').textContent = 'O acesso ainda não foi configurado. Avise o responsável pelo app.';
      showToast('Login indisponível: configuração do serviço incompleta.');
      return;
    }
    if(window.location.protocol === 'file:'){
      showToast('Abra o app pelo servidor local ou pelo site publicado para entrar.');
      return;
    }
    try{
      const app = firebase.initializeApp(config);
      auth = firebase.getAuth(app);
      db = firebase.initializeFirestore(app, {
        localCache: firebase.persistentLocalCache({
          tabManager: firebase.persistentMultipleTabManager(),
        }),
      });
      googleProvider = new firebase.GoogleAuthProvider();
      googleProvider.setCustomParameters({ hd: 'scaffoldeducation.com.br', prompt: 'select_account' });
      firebase.onAuthStateChanged(auth, (user) => {
        handleAuthStateChanged(user).catch((err) => {
          console.error('[Firestore]', err.code, err.message, err);
          sessionVersion++;
          showLogin();
          showToast('Não foi possível carregar sua sessão. Recarregue a página.');
        });
      }, (err) => {
        console.error('[Firestore]', err.code, err.message, err);
        sessionVersion++;
        showLogin();
        showToast('Não foi possível verificar sua sessão. Recarregue a página.');
      });
      button.disabled = false;
    }catch(e){
      console.error('[Firestore]', e.code, e.message, e);
      showToast('Não foi possível iniciar o login. Verifique a configuração do serviço.');
    }
  }

  // ---------- render: tabs ----------
  function renderTabs(){
    const nav = document.getElementById('tabs');
    nav.innerHTML = '';
    FLOORS.forEach(floor=>{
      const btn = document.createElement('button');
      btn.textContent = floor;
      if(floor === state.activeFloor) btn.classList.add('active');
      btn.addEventListener('click', ()=>{
        state.activeFloor = floor;
        renderTabs();
        renderRooms();
      });
      nav.appendChild(btn);
    });
  }

  // ---------- render: room list ----------
  function renderRooms(){
    const main = document.getElementById('roomList');
    main.innerHTML = '';
    const rooms = ROOMS.filter(r => r.floor === state.activeFloor);
    if(rooms.length === 0){
      const empty = document.createElement('div');
      empty.className = 'empty-floor';
      empty.textContent = 'Nenhuma sala de reunião neste andar.';
      main.appendChild(empty);
      return;
    }
    rooms.forEach(room=>{
      main.appendChild(renderRoomCard(room));
    });
    renderProgress();
  }

  function renderRoomCard(room){
    const entry = state.checkins[room.id] || {};
    const card = document.createElement('div');
    card.className = 'room-card';

    const head = document.createElement('div');
    head.className = 'room-head';
    const name = document.createElement('div');
    name.className = 'room-name';
    name.textContent = room.name;
    head.appendChild(name);
    const time = document.createElement('div');
    time.className = 'room-time';
    time.textContent = entry.time ? entry.time : '';
    head.appendChild(time);
    card.appendChild(head);

    const statusRow = document.createElement('div');
    statusRow.className = 'status-row';

    room.statuses.forEach(status=>{
      const button = document.createElement('button');
      button.className = 'status-btn ' + status + (entry.status === status ? ' selected' : '');
      button.innerHTML = '<span class="dot"></span> ' + STATUS_LABELS[status];
      button.addEventListener('click', ()=> toggleStatus(room.id, status));
      statusRow.appendChild(button);
    });
    card.appendChild(statusRow);
    card.appendChild(renderPhotoRow(room, entry));

    const note = document.createElement('textarea');
    note.className = 'note';
    note.placeholder = 'Observação (opcional)';
    note.value = entry.note || '';
    note.addEventListener('input', ()=>{ editVersion++; });
    note.addEventListener('change', ()=>{
      const e = state.checkins[room.id] || {status:null, note:'', time:null};
      e.note = note.value;
      state.checkins[room.id] = e;
      saveDay(state.date, room.id, e);
    });
    card.appendChild(note);

    return card;
  }

  // ---------- fotos ----------
  function photoRequiredFor(room, entry){
    return !!room.photoRequired && (!entry || entry.status !== 'occupied');
  }

  function renderPhotoRow(room, entry){
    const row = document.createElement('div');
    row.className = 'photo-row';
    const photo = state.photos[room.id];

    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.setAttribute('capture', 'environment');
    input.hidden = true;
    input.addEventListener('change', ()=>{
      const file = input.files && input.files[0];
      input.value = '';
      if(file) handlePhoto(room, file);
    });
    row.appendChild(input);

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn-photo';
    button.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>';
    const label = document.createElement('span');
    label.textContent = photo ? 'Trocar foto' : 'Foto';
    button.appendChild(label);
    button.setAttribute('aria-label', (photo ? 'Trocar foto de ' : 'Tirar foto de ') + room.name);
    button.addEventListener('click', ()=> input.click());
    row.appendChild(button);

    if(photo){
      const thumbWrap = document.createElement('div');
      thumbWrap.className = 'photo-thumb-wrap';
      const img = document.createElement('img');
      img.className = 'photo-thumb';
      img.src = photo;
      img.alt = 'Foto de ' + room.name;
      thumbWrap.appendChild(img);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'photo-remove';
      remove.setAttribute('aria-label', 'Remover foto de ' + room.name);
      remove.title = 'Remover foto';
      remove.innerHTML = '&times;';
      remove.addEventListener('click', ()=> removePhoto(room));
      thumbWrap.appendChild(remove);
      row.appendChild(thumbWrap);
    }

    if(photoRequiredFor(room, entry)){
      const badge = document.createElement('span');
      badge.className = 'photo-badge' + (photo ? ' done' : '');
      badge.textContent = photo ? 'Foto anexada' : 'Foto obrigatória';
      row.appendChild(badge);
    }
    return row;
  }

  async function handlePhoto(room, file){
    const date = state.date;
    showToast('Processando foto…');
    let dataUrl;
    try{
      dataUrl = await compressPhoto(file);
    }catch(e){
      console.error('[Foto]', e);
      showToast('Não foi possível processar a foto. Tente novamente.');
      return;
    }
    if(date !== state.date) return;
    state.photos[room.id] = dataUrl;
    photoVersion++;
    renderRooms();
    showToast('Foto salva.');
    savePhoto(date, room.id, dataUrl);
  }

  function removePhoto(room){
    delete state.photos[room.id];
    photoVersion++;
    renderRooms();
    savePhoto(state.date, room.id, null);
  }

  async function decodeImage(file){
    if(window.createImageBitmap){
      try{
        return await createImageBitmap(file, { imageOrientation: 'from-image' });
      }catch(e){ /* cai para o <img> abaixo */ }
    }
    const url = URL.createObjectURL(file);
    try{
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    }finally{
      URL.revokeObjectURL(url);
    }
  }

  function canvasToBlob(canvas, quality){
    return new Promise((resolve, reject)=>{
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('toBlob falhou')), 'image/jpeg', quality);
    });
  }

  function blobToDataUrl(blob){
    return new Promise((resolve, reject)=>{
      const reader = new FileReader();
      reader.onload = ()=> resolve(reader.result);
      reader.onerror = ()=> reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  // Lado maior até 1280px, JPEG; reduz qualidade e depois tamanho até ficar abaixo de 400 KB.
  async function compressPhoto(file){
    const source = await decodeImage(file);
    const width = source.width, height = source.height;
    if(!width || !height) throw new Error('imagem vazia');
    let scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(width, height));
    try{
      for(let attempt = 0; attempt < 4; attempt++){
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
        for(const quality of [0.7, 0.6, 0.5, 0.4]){
          const blob = await canvasToBlob(canvas, quality);
          if(blob.size <= PHOTO_MAX_BYTES) return blobToDataUrl(blob);
        }
        scale *= 0.8;
      }
    }finally{
      if(source.close) source.close();
    }
    throw new Error('foto continua grande demais');
  }

  function dataUrlToBlob(dataUrl){
    const [head, base64] = dataUrl.split(',');
    const mime = (head.match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for(let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }

  function photoFileName(room){
    return room.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') + '.jpg';
  }

  function toggleStatus(roomId, status){
    const current = state.checkins[roomId] || {};
    if(current.status === status){
      // undo
      current.status = null;
      current.time = null;
    } else {
      current.status = status;
      current.time = nowTime();
    }
    if(current.note === undefined) current.note = '';
    state.checkins[roomId] = current;
    saveDay(state.date, roomId, current);
    renderRooms();
  }

  function renderProgress(){
    const total = ROOMS.length;
    const done = ROOMS.filter(r => state.checkins[r.id] && state.checkins[r.id].status).length;
    document.getElementById('progressLabel').textContent = `${done}/${total} salas verificadas`;
    document.getElementById('progressFill').style.width = total ? `${(done/total)*100}%` : '0%';
  }

  // ---------- report ----------
  // Use fromCodePoint so the icons are encoding-agnostic (no literal emoji in source).
  const STATUS_ICONS = {
    ok:       String.fromCodePoint(0x2705),          // U+2705  checkmark box
    occupied: String.fromCodePoint(0x1F7E1),          // U+1F7E1 yellow circle
    warn:     String.fromCodePoint(0x1F50C, 0x274C), // U+1F50C + U+274C plug + cross
    equip:    String.fromCodePoint(0x1F534),         // U+1F534 red circle
  };

  // Mesmos textos usados nas linhas do relatório (usado nos cartões de foto do Discord).
  const STATUS_REPORT_TEXT = {
    ok: 'tudo certo',
    occupied: 'sala ocupada durante a verificação',
    warn: 'cabos desorganizados',
    equip: 'equipamentos ligados',
  };

  // Limite de segurança para a observação no cartão (o Discord aceita até 4096 na description).
  const PHOTO_EMBED_NOTE_MAX = 1000;

  function photoEmbedDescription(entry){
    const statusLine = (!entry || !entry.status || !STATUS_REPORT_TEXT[entry.status])
      ? 'não verificada'
      : `${STATUS_ICONS[entry.status]} ${STATUS_REPORT_TEXT[entry.status]} · ${entry.time || '--:--'}`;
    let note = (entry && typeof entry.note === 'string') ? entry.note.trim() : '';
    if(!note) return statusLine;
    if(note.length > PHOTO_EMBED_NOTE_MAX){
      note = note.slice(0, PHOTO_EMBED_NOTE_MAX - 1).trimEnd() + '\u2026'; // reticências (…)
    }
    return `${statusLine}\nobs: ${note}`;
  }

  function buildReportText(dateStr, checkins){
    const dt = new Date(dateStr+'T12:00:00');
    const dateLabel = dt.toLocaleDateString('pt-BR');
    const lines = [];
    lines.push(`Verificação de Salas – ${dateLabel}`);
    let problems = 0, checked = 0;
    FLOORS.forEach(floor=>{
      const rooms = ROOMS.filter(r=>r.floor===floor);
      if(rooms.length === 0) return;
      lines.push('');
      lines.push(floor);
      rooms.forEach(room=>{
        const e = checkins[room.id];
        if(!e || !e.status){
          lines.push(`  [ ] ${room.name} – não verificada`);
          return;
        }
        checked++;
        if(e.status === 'warn' || e.status === 'equip') problems++;
        if(e.status === 'ok'){
          lines.push(`  [${STATUS_ICONS.ok}] ${room.name} – tudo certo (${e.time || '--:--'})`);
        } else if(e.status === 'occupied'){
          lines.push(`  [${STATUS_ICONS.occupied}] ${room.name} – sala ocupada durante a verificação (${e.time || '--:--'})`);
        } else if(e.status === 'equip'){
          lines.push(`  [${STATUS_ICONS.equip}] ${room.name} – equipamentos ligados (${e.time || '--:--'})`);
        } else {
          lines.push(`  [${STATUS_ICONS.warn}] ${room.name} – cabos desorganizados (${e.time || '--:--'})`);
        }
        if(e.note && e.note.trim()){
          lines.push(`       obs: ${e.note.trim()}`);
        }
      });
    });
    lines.splice(1, 0, `${checked}/${ROOMS.length} verificadas · ${problems} com problema`);
    return lines.join('\n');
  }

  let currentReportDate = null;
  let currentReportCheckins = {};
  let currentReportPhotos = {};
  let reportLoading = false;
  // Cada busca do relatório recebe um número; só a mais recente atualiza a tela.
  let reportRequest = 0;
  const REPORT_ACTION_IDS = ['copyReportBtn', 'sendWhatsappBtn', 'sendDiscordBtn'];

  function setReportBusy(busy){
    reportLoading = busy;
    REPORT_ACTION_IDS.forEach(id => { document.getElementById(id).disabled = busy; });
  }

  async function openReport(){
    const request = ++reportRequest;
    document.getElementById('modalOverlay').classList.add('open');
    document.getElementById('reportText').textContent = 'Carregando…';
    setReportBusy(true);
    const days = await listRecentDays();
    if(request !== reportRequest) return;
    currentReportDate = state.date;
    renderDayChips(days);
    await showReportFor(state.date);
  }

  function renderDayChips(days){
    const wrap = document.getElementById('dayChips');
    wrap.innerHTML = '';
    days.forEach(d=>{
      const chip = document.createElement('button');
      chip.className = 'day-chip' + (d === currentReportDate ? ' active' : '');
      chip.textContent = formatChipLabel(d, state.date);
      chip.addEventListener('click', async ()=>{
        currentReportDate = d;
        renderDayChips(days);
        await showReportFor(d);
      });
      wrap.appendChild(chip);
    });
  }

  async function showReportFor(dateStr){
    const request = ++reportRequest;
    const reportText = document.getElementById('reportText');
    let data, photos;
    if(dateStr === state.date){
      data = state.checkins;
      photos = state.photos;
    } else {
      reportText.textContent = 'Carregando…';
      renderReportPhotos({});
      setReportBusy(true);
      [data, photos] = await Promise.all([loadDay(dateStr), loadPhotos(dateStr)]);
      // Resposta atrasada de uma data que não está mais selecionada: descarta.
      if(request !== reportRequest) return;
    }
    currentReportCheckins = data;
    currentReportPhotos = photos;
    renderReportPhotos(photos);
    const hasAny = Object.keys(data).length > 0;
    reportText.textContent = hasAny || dateStr === state.date
      ? buildReportText(dateStr, data)
      : 'Nenhuma sala verificada nesse dia.';
    setReportBusy(false);
  }

  function renderReportPhotos(photos){
    const wrap = document.getElementById('reportPhotos');
    wrap.innerHTML = '';
    const rooms = ROOMS.filter(r => photos[r.id]);
    wrap.hidden = rooms.length === 0;
    rooms.forEach(room=>{
      const fig = document.createElement('figure');
      fig.className = 'report-photo';
      const img = document.createElement('img');
      img.src = photos[room.id];
      img.alt = 'Foto de ' + room.name;
      const cap = document.createElement('figcaption');
      cap.textContent = room.name;
      fig.appendChild(img);
      fig.appendChild(cap);
      wrap.appendChild(fig);
    });
  }

  function closeReport(){
    reportRequest++;
    document.getElementById('modalOverlay').classList.remove('open');
  }

  async function copyReport(){
    const text = document.getElementById('reportText').textContent;
    try{
      await navigator.clipboard.writeText(text);
      showToast('Relatório copiado!');
    }catch(e){
      // fallback
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try{
        document.execCommand('copy');
        showToast('Relatório copiado!');
      }catch(e2){
        showToast('Não foi possível copiar. Selecione o texto manualmente.');
      }
      document.body.removeChild(ta);
    }
  }

  // ---------- WhatsApp share ----------
  function sendWhatsapp(){
    const text = document.getElementById('reportText').textContent;
    const url = 'https://wa.me/?text=' + encodeURIComponent(text);
    window.open(url, '_blank');
  }

  // ---------- Discord webhook ----------
  const DISCORD_KEY = 'discordWebhookUrl';
  const DISCORD_LIMIT = 1900;
  const DISCORD_OVERFLOW_MSG = '\n\n(relatório completo disponível no botão Copiar)';
  const DISCORD_HOSTS = ['discord.com', 'discordapp.com', 'ptb.discord.com', 'canary.discord.com'];

  // Retorna '' se a URL for um webhook do Discord válido, ou o motivo da recusa.
  function webhookUrlError(value){
    let url;
    try{
      url = new URL(value);
    }catch(e){
      return 'URL inválida. Cole a Webhook URL completa do Discord.';
    }
    if(url.protocol !== 'https:') return 'A Webhook URL precisa começar com https://.';
    if(!DISCORD_HOSTS.includes(url.hostname)) return 'A URL precisa ser de um webhook do Discord (discord.com).';
    if(!url.pathname.startsWith('/api/webhooks/')) return 'A URL precisa ser de um webhook (/api/webhooks/...).';
    return '';
  }

  async function sendDiscord(){
    const webhookUrl = (localStorage.getItem(DISCORD_KEY) || '').trim();
    if(!webhookUrl){
      openWebhookModal();
      return;
    }
    const urlError = webhookUrlError(webhookUrl);
    if(urlError){
      showToast(urlError);
      openWebhookModal();
      return;
    }
    const missing = ROOMS.filter(room =>
      photoRequiredFor(room, currentReportCheckins[room.id]) && !currentReportPhotos[room.id]
    );
    if(missing.length){
      const names = missing.map(r => r.name).join(', ');
      const ok = await confirmDialog(`Faltam fotos obrigatórias: ${names}. Enviar mesmo assim?`, 'Enviar');
      if(!ok) return;
    }
    let text = document.getElementById('reportText').textContent;
    if(text.length > DISCORD_LIMIT){
      text = text.slice(0, DISCORD_LIMIT - DISCORD_OVERFLOW_MSG.length) + DISCORD_OVERFLOW_MSG;
    }
    const files = ROOMS.filter(r => currentReportPhotos[r.id])
      .map(r => ({
        room: r,
        name: photoFileName(r),
        blob: dataUrlToBlob(currentReportPhotos[r.id]),
      }));
    const button = document.getElementById('sendDiscordBtn');
    button.disabled = true;
    try{
      const requests = [];
      if(!files.length){
        requests.push({
          method:'POST',
          headers:{'Content-Type':'application/json'},
          body:JSON.stringify({content: text})
        });
      } else {
        // Discord aceita até 10 embeds/anexos por mensagem: o texto vai na primeira.
        // Cada foto vai num embed com o nome da sala, apontando para o anexo.
        for(let i = 0; i < files.length; i += 10){
          const chunk = files.slice(i, i + 10);
          const payload = {
            embeds: chunk.map(f => ({
              title: f.room.name,
              description: photoEmbedDescription(currentReportCheckins[f.room.id]),
              color: 15903035, // #f2a93b (--accent)
              image: { url: 'attachment://' + f.name },
            })),
            attachments: chunk.map((f, k) => ({ id: k, filename: f.name })),
          };
          // O Discord descarta linhas em branco no fim do texto; uma linha com
          // espaço de largura zero (U+200B) cria o respiro antes dos cartões.
          if(i === 0) payload.content = text + '\n\u200B';
          const form = new FormData();
          form.append('payload_json', JSON.stringify(payload));
          chunk.forEach((f, k) => form.append(`files[${k}]`, f.blob, f.name));
          // Sem header Content-Type: o navegador define o boundary do multipart.
          requests.push({ method:'POST', body: form });
        }
      }
      for(const options of requests){
        const res = await fetch(webhookUrl, options);
        if(!(res.ok || res.status === 204)){
          showToast('Erro ao enviar (' + res.status + '). Verifique a Webhook URL.');
          return;
        }
      }
      showToast(files.length ? `Enviado ao Discord com ${files.length} foto(s)!` : 'Enviado ao Discord!');
    }catch(err){
      showToast('Falha de rede ao enviar ao Discord.');
    }finally{
      button.disabled = reportLoading;
    }
  }

  // ---------- confirmação (modal no padrão do app) ----------
  function confirmDialog(message, confirmLabel){
    const overlay = document.getElementById('confirmOverlay');
    document.getElementById('confirmMessage').textContent = message;
    document.getElementById('confirmOkBtn').textContent = confirmLabel || 'Confirmar';
    overlay.classList.add('open');
    return new Promise(resolve=>{
      const finish = (value)=>{
        overlay.classList.remove('open');
        okBtn.removeEventListener('click', onOk);
        cancelBtn.removeEventListener('click', onCancel);
        overlay.removeEventListener('click', onOverlay);
        resolve(value);
      };
      const okBtn = document.getElementById('confirmOkBtn');
      const cancelBtn = document.getElementById('confirmCancelBtn');
      const onOk = ()=> finish(true);
      const onCancel = ()=> finish(false);
      const onOverlay = (ev)=>{ if(ev.target === overlay) finish(false); };
      okBtn.addEventListener('click', onOk);
      cancelBtn.addEventListener('click', onCancel);
      overlay.addEventListener('click', onOverlay);
      okBtn.focus();
    });
  }

  // ---------- Webhook config modal ----------
  function openWebhookModal(){
    const saved = localStorage.getItem(DISCORD_KEY) || '';
    document.getElementById('webhookInput').value = saved;
    document.getElementById('webhookOverlay').classList.add('open');
    setTimeout(()=>document.getElementById('webhookInput').focus(), 80);
  }

  function closeWebhookModal(){
    document.getElementById('webhookOverlay').classList.remove('open');
  }

  function saveWebhook(){
    const val = document.getElementById('webhookInput').value.trim();
    if(!val){
      showToast('Cole a URL do webhook antes de salvar.');
      return;
    }
    const urlError = webhookUrlError(val);
    if(urlError){
      showToast(urlError);
      return;
    }
    localStorage.setItem(DISCORD_KEY, val);
    closeWebhookModal();
    showToast('Webhook salvo!');
  }

  // ---------- Painel ----------
  const PANEL_PERIODS = [7, 30, 90];
  let panelPeriod = 30;
  let panelDays = null;     // [{ id:'AAAA-MM-DD', rooms:{...} }] em memória enquanto o modal está aberto
  let panelRequest = 0;

  function isProblem(status){ return status === 'warn' || status === 'equip'; }

  function minutesFromTime(time){
    const m = /^(\d{1,2}):(\d{2})$/.exec(time || '');
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  }

  function timeFromMinutes(total){
    const t = Math.round(total);
    return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
  }

  function shortDate(dateStr){
    return dateStr.slice(8, 10) + '/' + dateStr.slice(5, 7);
  }

  function weekday(dateStr){
    return new Date(dateStr + 'T12:00:00').getDay();
  }

  function mondayOf(dateStr){
    const wd = weekday(dateStr);
    return addDays(dateStr, wd === 0 ? -6 : 1 - wd);
  }

  function escapeHtml(text){
    return String(text).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }

  async function openPanel(){
    if(!state.user || !db) return;
    const request = ++panelRequest;
    panelDays = null;
    document.getElementById('panelOverlay').classList.add('open');
    renderPanelChips();
    document.getElementById('panelBody').innerHTML = '<p class="panel-empty">Carregando…</p>';
    try{
      const recent = firebase.query(
        firebase.collection(db, 'rondas'),
        firebase.orderBy(firebase.documentId(), 'desc'),
        firebase.limit(90)
      );
      const snapshot = await firebase.getDocs(recent);
      if(request !== panelRequest) return;
      panelDays = snapshot.docs
        .filter(day => /^\d{4}-\d{2}-\d{2}$/.test(day.id))
        .map(day => ({ id: day.id, rooms: day.data().rooms || {} }));
      // O dia atual usa o estado local (inclui marcações que ainda estão sincronizando).
      const today = panelDays.find(d => d.id === state.date);
      if(today) today.rooms = state.checkins;
      else if(Object.keys(state.checkins).length) panelDays.unshift({ id: state.date, rooms: state.checkins });
      renderPanel();
    }catch(e){
      console.error('[Firestore]', e.code, e.message, e);
      if(request !== panelRequest) return;
      document.getElementById('panelBody').innerHTML = '<p class="panel-empty">Não foi possível carregar o painel.</p>';
      showToast(`Não foi possível carregar o painel (${e.code || 'erro-desconhecido'}).`);
    }
  }

  function closePanel(){
    panelRequest++;
    panelDays = null;
    document.getElementById('panelOverlay').classList.remove('open');
  }

  function renderPanelChips(){
    const wrap = document.getElementById('panelChips');
    wrap.innerHTML = '';
    PANEL_PERIODS.forEach(days=>{
      const chip = document.createElement('button');
      chip.className = 'day-chip' + (days === panelPeriod ? ' active' : '');
      chip.textContent = days + ' dias';
      chip.setAttribute('aria-pressed', days === panelPeriod ? 'true' : 'false');
      chip.addEventListener('click', ()=>{
        panelPeriod = days;
        renderPanelChips();
        if(panelDays) renderPanel();
      });
      wrap.appendChild(chip);
    });
  }

  // Rondas seguidas sem problemas, da mais recente para trás (independe do período;
  // dias sem ronda, como fins de semana, não interrompem a sequência).
  function currentCleanStreak(){
    let streak = 0;
    const days = panelDays.slice().sort((a, b) => b.id.localeCompare(a.id));
    for(const day of days){
      const entries = ROOMS.map(r => day.rooms[r.id]).filter(e => e && e.status);
      if(!entries.length) continue;
      if(entries.some(e => isProblem(e.status))) break;
      streak++;
    }
    return streak;
  }

  // Cor pela intensidade: âmbar (pouco) até vermelho (o máximo do gráfico).
  function heatColor(value, max){
    const pct = max > 0 ? Math.round(Math.min(1, value / max) * 100) : 0;
    return `color-mix(in srgb, var(--warn) ${pct}%, var(--accent))`;
  }

  // Calcula todos os indicadores do período a partir dos dias em memória.
  function computePanel(period){
    const today = todayKey();
    const from = addDays(today, -(period - 1));
    const days = panelDays.filter(d => d.id >= from && d.id <= today);

    const ranking = {};
    ROOMS.forEach(r => { ranking[r.id] = { room: r, warn: 0, equip: 0 }; });
    const problemsByDay = {};
    const rondaDays = [];
    let okCount = 0, assessed = 0;   // assessed = ok + problemas (salas ocupadas não entram)
    days.forEach(day=>{
      let problems = 0, checked = 0, first = null;
      ROOMS.forEach(room=>{
        const e = day.rooms[room.id];
        if(!e || !e.status) return;
        checked++;
        if(e.status === 'ok') okCount++;
        if(e.status === 'ok' || isProblem(e.status)) assessed++;
        if(e.status === 'warn') ranking[room.id].warn++;
        if(e.status === 'equip') ranking[room.id].equip++;
        if(isProblem(e.status)) problems++;
        const min = minutesFromTime(e.time);
        if(min !== null && (first === null || min < first)) first = min;
      });
      problemsByDay[day.id] = problems;
      if(checked > 0) rondaDays.push({ id: day.id, problems, first });
    });

    // Evolução: por dia (7 dias) ou por semana iniciando na segunda (30/90 dias).
    const buckets = [];
    if(period === 7){
      for(let d = from; d <= today; d = addDays(d, 1)){
        buckets.push({ top: WEEKDAYS[weekday(d)], bottom: shortDate(d), title: shortDate(d), value: problemsByDay[d] || 0 });
      }
    } else {
      for(let mon = mondayOf(from); mon <= today; mon = addDays(mon, 7)){
        let value = 0;
        for(let i = 0; i < 7; i++){
          const d = addDays(mon, i);
          if(d >= from && d <= today) value += problemsByDay[d] || 0;
        }
        // Rótulo = intervalo real da semana dentro do período (ex.: "02/11" / "a 08/11").
        const start = mon < from ? from : mon;
        const end = addDays(mon, 6) > today ? today : addDays(mon, 6);
        buckets.push({
          top: shortDate(start),
          bottom: start === end ? '' : 'a ' + shortDate(end),
          title: start === end ? shortDate(start) : `${shortDate(start)} a ${shortDate(end)}`,
          value,
        });
      }
    }

    let businessDays = 0;
    for(let d = from; d <= today; d = addDays(d, 1)){
      const wd = weekday(d);
      if(wd !== 0 && wd !== 6) businessDays++;
    }
    const firsts = rondaDays.map(r => r.first).filter(v => v !== null);
    return {
      from, today,
      ranking: Object.values(ranking),
      buckets,
      businessDays,
      rondas: rondaDays.length,
      cleanDays: rondaDays.filter(r => r.problems === 0).length,
      cleanStreak: currentCleanStreak(),
      okRate: assessed ? okCount / assessed : null,
      avgStart: firsts.length ? firsts.reduce((a, b) => a + b, 0) / firsts.length : null,
      earliest: firsts.length ? Math.min(...firsts) : null,
      latest: firsts.length ? Math.max(...firsts) : null,
    };
  }

  function renderPanel(){
    const data = computePanel(panelPeriod);
    const body = document.getElementById('panelBody');
    const parts = [];
    parts.push(`<p class="panel-range">${shortDate(data.from)} a ${shortDate(data.today)}</p>`);

    // Ranking de problemas
    const withProblems = data.ranking
      .map(r => ({ ...r, total: r.warn + r.equip }))
      .filter(r => r.total > 0)
      .sort((a, b) => b.total - a.total || ROOMS.indexOf(a.room) - ROOMS.indexOf(b.room));
    const clean = data.ranking.filter(r => r.warn + r.equip === 0).map(r => r.room.name);
    parts.push('<section class="panel-section"><h3>Ranking de problemas</h3>');
    if(!withProblems.length){
      parts.push('<p class="panel-empty">Nenhum problema registrado no período.</p>');
    } else {
      const max = withProblems[0].total;
      parts.push('<ol class="rank-list">');
      withProblems.forEach(r=>{
        const detail = [];
        if(r.warn) detail.push(`cabos ${r.warn}`);
        if(r.equip) detail.push(`equipamentos ${r.equip}`);
        parts.push(`<li class="rank-item">
          <div class="rank-line"><span class="rank-name">${escapeHtml(r.room.name)}</span><span class="rank-total" style="color:${heatColor(r.total, max)}">${r.total}</span></div>
          <div class="rank-track"><div class="rank-fill" style="width:${(r.total / max) * 100}%;background:${heatColor(r.total, max)}"></div></div>
          <div class="rank-detail">${detail.join(' · ')}</div>
        </li>`);
      });
      parts.push('</ol>');
      if(clean.length) parts.push(`<p class="panel-note">Sem problemas: ${clean.map(escapeHtml).join(', ')}</p>`);
    }
    parts.push('</section>');

    // Evolução
    const maxBucket = Math.max(1, ...data.buckets.map(b => b.value));
    const dense = data.buckets.length > 8;
    parts.push(`<section class="panel-section"><h3>Evolução</h3><p class="panel-note">Problemas por ${panelPeriod === 7 ? 'dia' : 'semana (segunda a domingo)'}</p>`);
    parts.push(`<div class="evo-chart${dense ? ' dense' : ''}" role="img" aria-label="Problemas por ${panelPeriod === 7 ? 'dia' : 'semana'}">`);
    data.buckets.forEach((b, i)=>{
      const height = b.value ? Math.max(4, (b.value / maxBucket) * 100) : 0;
      // Em 90 dias, rótulo a cada 3 colunas (contando a partir da última) para não encavalar.
      const showLabel = !dense || (data.buckets.length - 1 - i) % 3 === 0;
      const color = b.value ? `;background:${heatColor(b.value, maxBucket)}` : '';
      parts.push(`<div class="evo-col" title="${b.title}: ${b.value}">
        <div class="evo-plot"><span class="evo-value">${b.value}</span><div class="evo-bar${b.value ? '' : ' zero'}" style="height:${height}%${color}"></div></div>
        <div class="evo-label">${showLabel ? `${b.top}<br>${b.bottom}` : ''}</div>
      </div>`);
    });
    parts.push('</div></section>');

    // Regularidade da ronda
    parts.push('<section class="panel-section"><h3>Regularidade da ronda</h3><div class="reg-grid">');
    parts.push(`<div class="reg-card"><span class="reg-label">Rondas feitas</span><span class="reg-value">${data.rondas}/${data.businessDays}</span><span class="reg-sub">dias úteis no período</span></div>`);
    parts.push(`<div class="reg-card"><span class="reg-label">Tudo certo</span><span class="reg-value">${data.okRate === null ? '—' : Math.round(data.okRate * 100) + '%'}</span><span class="reg-sub">das salas verificadas</span></div>`);
    parts.push(`<div class="reg-card wide"><span class="reg-label">Dias sem problemas</span><span class="reg-value">${data.rondas ? `${data.cleanDays}/${data.rondas}` : '—'}</span><span class="reg-sub">rondas do período sem nenhum problema · sequência atual: ${data.cleanStreak} ${data.cleanStreak === 1 ? 'ronda' : 'rondas'}</span></div>`);
    parts.push(`<div class="reg-card wide"><span class="reg-label">Horário de início</span><span class="reg-value">${data.avgStart === null ? '—' : timeFromMinutes(data.avgStart)}</span><span class="reg-sub">${data.avgStart === null ? 'sem rondas no período' : `média · mais cedo ${timeFromMinutes(data.earliest)} · mais tarde ${timeFromMinutes(data.latest)}`}</span></div>`);
    parts.push('</div><p class="panel-note">Dias úteis = segunda a sexta; feriados não são descontados. Rondas em fim de semana contam no total feito. Em "Tudo certo", salas ocupadas não entram na conta.</p></section>');

    body.innerHTML = parts.join('');
  }

  // ---------- toast ----------
  let toastTimer = null;
  function showToast(msg){
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(()=> el.classList.remove('show'), 2200);
  }

  // ---------- init ----------
  function init(){
    document.getElementById('headerDate').textContent = formatHeaderDate(state.date);
    renderTabs();
    showLogin();

    document.getElementById('openReportBtn').addEventListener('click', openReport);
    document.getElementById('closeReportBtn').addEventListener('click', closeReport);
    document.getElementById('modalOverlay').addEventListener('click', (ev)=>{
      if(ev.target.id === 'modalOverlay') closeReport();
    });
    document.getElementById('copyReportBtn').addEventListener('click', copyReport);
    document.getElementById('sendWhatsappBtn').addEventListener('click', sendWhatsapp);
    document.getElementById('sendDiscordBtn').addEventListener('click', sendDiscord);
    // Webhook modal
    document.getElementById('openWebhookBtn').addEventListener('click', openWebhookModal);
    // Painel
    document.getElementById('openPanelBtn').addEventListener('click', openPanel);
    document.getElementById('closePanelBtn').addEventListener('click', closePanel);
    document.getElementById('panelOverlay').addEventListener('click', (ev)=>{
      if(ev.target.id === 'panelOverlay') closePanel();
    });
    document.getElementById('closeWebhookBtn').addEventListener('click', closeWebhookModal);
    document.getElementById('closeWebhookBtn2').addEventListener('click', closeWebhookModal);
    document.getElementById('saveWebhookBtn').addEventListener('click', saveWebhook);
    document.getElementById('webhookOverlay').addEventListener('click', (ev)=>{
      if(ev.target.id === 'webhookOverlay') closeWebhookModal();
    });
    document.getElementById('webhookInput').addEventListener('keydown', (ev)=>{
      if(ev.key === 'Enter') saveWebhook();
    });
    document.getElementById('loginGoogleBtn').addEventListener('click', signInGoogle);
    document.getElementById('signOutBtn').addEventListener('click', signOutUser);
    document.addEventListener('visibilitychange', () => {
      if(document.visibilityState === 'visible' && state.user && !state.loading){
        // Confirma a observação em edição antes de reconstruir os cards.
        const active = document.activeElement;
        if(active && active.classList.contains('note')) active.blur();
        refreshDay();
      }
    });
    initializeFirebase();
  }

  init();

  // ---------- PWA: registrar service worker ----------
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./service-worker.js');
    });
  }
})();
