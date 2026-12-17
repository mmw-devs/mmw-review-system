const token = new URLSearchParams(location.search).get('token') ?? '';
const byId = id => document.getElementById(id);
const state = { files: [], cover: null, sessionId: '', result: null, busy: false };

function fmtSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

function setStatus(text, error = false) {
  const element = byId('status');
  element.textContent = text;
  element.className = error ? 'status error' : 'status';
}

function setExportStatus(text, error = false) {
  const element = byId('export-status');
  element.textContent = text;
  element.className = error ? 'status error' : 'status';
}

async function api(path, options = {}) {
  const headers = { 'X-MMW-Token': token, ...(options.headers ?? {}) };
  const response = await fetch(path, { ...options, headers });
  if (!response.ok) {
    let message = '请求失败，请重试。';
    let fields;
    try {
      const body = await response.json();
      if (body && typeof body.error === 'string') message = body.error;
      if (body && body.fields && typeof body.fields === 'object') fields = body.fields;
    } catch {}
    const error = new Error(message);
    if (fields) error.fields = fields;
    throw error;
  }
  return response;
}

function clearFieldError(id) {
  const input = byId(id);
  if (!input) return;
  input.classList.remove('invalid');
  input.removeAttribute('aria-invalid');
  const label = input.closest('label');
  const error = label?.querySelector('.field-error');
  if (error) error.remove();
}

function clearFieldErrors() {
  for (const id of ['duty', 'name', 'short', 'type', 'description', 'docLink', 'videoLink', 'cover']) {
    clearFieldError(id);
  }
}

function showFieldErrors(errors) {
  clearFieldErrors();
  let first = null;
  for (const [id, message] of Object.entries(errors)) {
    const input = byId(id);
    if (!input) continue;
    input.classList.add('invalid');
    input.setAttribute('aria-invalid', 'true');
    const label = input.closest('label');
    if (label) {
      const error = document.createElement('span');
      error.className = 'field-error';
      error.textContent = message;
      label.append(error);
    }
    if (!first) first = input;
  }
  if (first) first.focus();
}

function validateForm() {
  const errors = {};
  const duty = byId('duty').value.trim();
  if (!duty) errors.duty = '请填写副本短 ID。';
  else if (!/^[a-z0-9]+(?:_[a-z0-9]+)*$/.test(duty)) errors.duty = '副本短 ID 使用小写字母、数字和下划线。';
  if (!byId('name').value.trim()) errors.name = '请填写副本名称。';
  for (const [id, label] of [['docLink', '原文档链接'], ['videoLink', '视频攻略链接']]) {
    const value = byId(id).value.trim();
    if (!value) continue;
    let valid = false;
    try {
      const url = new URL(value);
      valid = (url.protocol === 'http:' || url.protocol === 'https:')
        && !url.username && !url.password && /^https?:\/\/[^/?#]/i.test(value);
    } catch {}
    if (!valid) errors[id] = label + '须为无账号密码的 HTTP(S) 地址。';
  }
  if (state.cover && !/\.(?:png|jpe?g|gif|webp)$/i.test(state.cover.name)) {
    errors.cover = '封面图片只支持 PNG、JPEG、GIF 或 WebP。';
  }
  return errors;
}

function addFiles(fileList) {
  const incoming = Array.from(fileList);
  const skipped = incoming.filter(file => !/\.docx$/i.test(file.name));
  if (skipped.length) setStatus('只支持 .docx 文件，已忽略：' + skipped.map(file => file.name).join('、'), true);
  const files = new Map(state.files.map(file => [file.name, file]));
  for (const file of incoming) if (/\.docx$/i.test(file.name)) files.set(file.name, file);
  state.files = [...files.values()];
  renderFiles();
}

function renderFiles() {
  const list = byId('file-list');
  list.replaceChildren();
  for (const file of state.files) {
    const row = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = file.name;
    const size = document.createElement('span');
    size.className = 'size';
    size.textContent = fmtSize(file.size);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'small';
    remove.textContent = '移除';
    remove.addEventListener('click', () => {
      state.files = state.files.filter(item => item.name !== file.name);
      renderFiles();
    });
    row.append(name, size, remove);
    list.append(row);
  }
}

function metadata() {
  const value = id => byId(id).value.trim();
  const data = { duty: value('duty'), name: value('name') };
  for (const key of ['short', 'description', 'docLink', 'videoLink']) {
    const current = value(key);
    if (current) data[key] = current;
  }
  const type = byId('type').value;
  if (type) data.type = type;
  if (state.cover) data.banner = 'cover';
  return data;
}

function findDutyNode(strategy) {
  if (!strategy || typeof strategy !== 'object' || !strategy.nodes || typeof strategy.nodes !== 'object') return null;
  for (const [duty, node] of Object.entries(strategy.nodes)) {
    if (!/^[a-z0-9]+(?:_[a-z0-9]+)*$/.test(duty)) continue;
    if (node && typeof node === 'object' && typeof node.name === 'string' && typeof node.title === 'string') {
      return { duty, node };
    }
  }
  return null;
}

async function onImportStrategy(event) {
  const input = event.target;
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  try {
    const strategy = JSON.parse(await file.text());
    const found = findDutyNode(strategy);
    if (!found) throw new Error('未能从文件中找到副本信息。');
    byId('duty').value = found.duty;
    for (const key of ['name', 'short', 'description', 'docLink', 'videoLink']) {
      byId(key).value = typeof found.node[key] === 'string' ? found.node[key] : '';
    }
    byId('type').value = ['raid', 'ultimate', 'trial'].includes(found.node.type) ? found.node.type : '';
    clearFieldErrors();
    byId('import-info').textContent = found.node.banner
      ? '已填入副本信息。已有封面不会自动沿用，需要重新选择封面图片。'
      : '已填入副本信息。';
  } catch (error) {
    byId('import-info').textContent = error instanceof Error ? error.message : '无法读取 strategy.json。';
  }
}

function issueGroup(title, issues, className) {
  if (!issues.length) return null;
  const group = document.createElement('div');
  group.className = 'issue-group';
  const heading = document.createElement('h3');
  heading.textContent = title + '（' + issues.length + '）';
  group.append(heading);
  for (const issue of issues) {
    const box = document.createElement('div');
    box.className = 'issue ' + className;
    const head = document.createElement('div');
    head.className = 'issue-head';
    const code = document.createElement('span');
    code.className = 'code';
    code.textContent = issue.code;
    head.append(code);
    const location = issue.location || (Array.isArray(issue.source) ? issue.source.join(' / ') : '');
    if (location) {
      const source = document.createElement('span');
      source.textContent = location;
      head.append(source);
    }
    const message = document.createElement('div');
    message.className = 'message';
    message.textContent = issue.message;
    box.append(head, message);
    if (issue.original) {
      const original = document.createElement('div');
      original.className = 'issue-original';
      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = '原文：';
      original.append(label, document.createTextNode(issue.original));
      box.append(original);
    }
    group.append(box);
  }
  return group;
}

function renderIssues(issues) {
  const root = byId('issues');
  root.replaceChildren();
  const groups = [
    ['阻塞问题（必须处理）', issues.filter(issue => issue.severity === 'error'), 'issue-error'],
    ['需要核对的外观差异', issues.filter(issue => issue.severity === 'appearance'), 'issue-appearance'],
    ['提醒（不阻塞）', issues.filter(issue => issue.severity === 'info'), 'issue-info'],
  ];
  for (const [title, items, className] of groups) {
    const group = issueGroup(title, items, className);
    if (group) root.append(group);
  }
  if (!issues.length) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.textContent = '转换没有发现问题。';
    root.append(empty);
  }
}

function showResult(result) {
  const section = byId('result');
  section.hidden = false;
  const summary = byId('summary');
  summary.replaceChildren();
  byId('config-info').textContent = typeof result.config === 'string'
    ? '使用的转换配置：' + result.config
      + (result.config === 'default' ? '（没有找到与副本短 ID 同名的专用配置）' : '')
    : '';
  const confirmWrap = byId('confirm-wrap');
  const confirm = byId('confirm');
  confirm.checked = false;
  const exportButton = byId('export');
  exportButton.hidden = true;
  exportButton.disabled = true;
  const previewWrap = byId('preview-wrap');
  const previewFrame = byId('preview-frame');
  previewWrap.hidden = true;
  previewFrame.removeAttribute('src');
  setExportStatus('');

  if (result.status === 'failed') {
    confirmWrap.hidden = true;
    const failed = document.createElement('p');
    failed.className = 'status error';
    failed.textContent = '转换未完成，请根据下面的问题修改后重新转换。';
    summary.append(failed);
    renderIssues(result.issues ?? []);
    return;
  }

  const counts = result.summary ?? {};
  summary.textContent = '攻略节点 ' + (counts.nodes ?? 0) + ' 个，图片文件 ' + (counts.assets ?? 0)
    + ' 份，输出文件 ' + (counts.files ?? 0) + ' 个，重复图片 ' + (counts.duplicates ?? 0)
    + ' 组，删除线 ' + (counts.strikes ?? 0) + ' 处，标题层级提醒 ' + (counts.headings ?? 0) + ' 处。';
  renderIssues(result.issues ?? []);
  if (typeof result.preview === 'string') {
    previewWrap.hidden = false;
    byId('preview-link').href = result.preview;
    previewFrame.src = result.preview;
  }
  const needsConfirmation = !!result.needsConfirmation;
  confirmWrap.hidden = !needsConfirmation;
  exportButton.hidden = false;
  exportButton.disabled = needsConfirmation;
}

async function onConvert() {
  if (state.busy) return;
  const convertButton = byId('convert');
  state.busy = true;
  convertButton.disabled = true;
  setStatus('');
  clearFieldErrors();
  try {
    if (!state.files.length) throw new Error('请先选择 Word 文件。');
    const fieldErrors = validateForm();
    if (Object.keys(fieldErrors).length) {
      showFieldErrors(fieldErrors);
      setStatus('请检查标红的投稿信息。', true);
      return;
    }
    const payload = metadata();
    setStatus('正在创建转换会话…');
    const sessionResponse = await api('/api/sessions', { method:'POST' });
    const session = await sessionResponse.json();
    state.sessionId = session.id;
    if (state.cover) {
      setStatus('正在上传封面图片…');
      await api('/api/sessions/' + encodeURIComponent(session.id) + '/cover?name=' + encodeURIComponent(state.cover.name),
        { method:'PUT', body:state.cover });
    }
    for (const [index, file] of state.files.entries()) {
      setStatus('正在上传 ' + (index + 1) + '/' + state.files.length + '：' + file.name);
      await api('/api/sessions/' + encodeURIComponent(session.id) + '/files?name=' + encodeURIComponent(file.name),
        { method:'PUT', body:file });
    }
    setStatus('正在转换并检查原文，请稍候…');
    const resultResponse = await api('/api/sessions/' + encodeURIComponent(session.id) + '/convert', {
      method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(payload),
    });
    const result = await resultResponse.json();
    state.result = result;
    showResult(result);
    setStatus(result.status === 'failed' ? '转换未完成，请查看问题。' : '转换完成，请检查以下结果。',
      result.status === 'failed');
  } catch (error) {
    if (error && typeof error === 'object' && error.fields) showFieldErrors(error.fields);
    state.result = null;
    state.sessionId = '';
    byId('result').hidden = true;
    setStatus(error instanceof Error ? error.message : '操作失败。', true);
  } finally {
    state.busy = false;
    convertButton.disabled = false;
  }
}

async function onExport() {
  if (!state.sessionId || !state.result || state.result.status !== 'candidate') return;
  const exportButton = byId('export');
  exportButton.disabled = true;
  setExportStatus('正在生成内容压缩包…');
  try {
    const body = state.result.needsConfirmation ? { confirmed: byId('confirm').checked } : {};
    const exportResponse = await api('/api/sessions/' + encodeURIComponent(state.sessionId) + '/export', {
      method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(body),
    });
    const info = await exportResponse.json();
    setExportStatus('正在准备下载…');
    const download = await api(info.download);
    const blob = await download.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = info.filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    setExportStatus('已生成压缩包：' + info.filename + '（' + info.files + ' 个文件，' + fmtSize(info.bytes) + '）');
  } catch (error) {
    setExportStatus(error instanceof Error ? error.message : '导出失败，请重试。', true);
  } finally {
    exportButton.disabled = !!(state.result?.needsConfirmation && !byId('confirm').checked);
  }
}

byId('drop').addEventListener('dragover', event => {
  event.preventDefault();
  byId('drop').classList.add('over');
});
byId('drop').addEventListener('dragleave', () => byId('drop').classList.remove('over'));
byId('drop').addEventListener('drop', event => {
  event.preventDefault();
  byId('drop').classList.remove('over');
  if (event.dataTransfer?.files) addFiles(event.dataTransfer.files);
});
byId('files').addEventListener('change', event => {
  const input = event.target;
  if (input.files) addFiles(input.files);
  input.value = '';
});
byId('cover').addEventListener('change', event => {
  const input = event.target;
  state.cover = input.files && input.files[0] ? input.files[0] : null;
  clearFieldError('cover');
  byId('cover-info').textContent = state.cover
    ? '已选择封面：' + state.cover.name + '（' + fmtSize(state.cover.size) + '）'
    : '';
});
byId('import-strategy').addEventListener('change', onImportStrategy);
for (const id of ['duty', 'name', 'short', 'type', 'description', 'docLink', 'videoLink']) {
  byId(id).addEventListener('input', () => clearFieldError(id));
  byId(id).addEventListener('change', () => clearFieldError(id));
}
byId('convert').addEventListener('click', onConvert);
byId('export').addEventListener('click', onExport);
byId('confirm').addEventListener('change', event => {
  if (!state.result || state.result.status !== 'candidate') return;
  byId('export').disabled = !!(state.result.needsConfirmation && !event.target.checked);
});
