/**
 * Brain · Leitor da pasta "RESULTADOS CLIENTES" do Google Drive
 *
 * Este script roda na conta do Google do Alan e responde a poucos pedidos do Brain
 * (sempre com a senha SYNC_KEY): listar as planilhas novas, entregar um arquivo e
 * arquivá-lo em "processados" ou "erros". Ele NÃO apaga nada e só enxerga o que está
 * dentro da pasta RESULTADOS CLIENTES.
 *
 * Estrutura esperada:
 *   RESULTADOS CLIENTES / NOME DO CLIENTE / arquivo.xlsx  (ou .csv)
 * O nome da pasta precisa ser igual ao nome do cliente no Brain.
 *
 * Configuração (Configurações do projeto > Propriedades do script):
 *   SYNC_KEY          = a senha (a mesma que fica no servidor do Brain)
 *   ROOT_FOLDER_NAME  = (opcional) nome da pasta raiz; padrão "RESULTADOS CLIENTES"
 */

var ARQUIVOS = ['processados', 'erros'];

function doGet(e) {
  try {
    var p = (e && e.parameter) || {};
    var key = PropertiesService.getScriptProperties().getProperty('SYNC_KEY');
    if (!key || p.key !== key) return json_({ error: 'não autorizado' });
    if (p.action === 'list') return json_(list_());
    if (p.action === 'get') return json_(get_(p.id));
    if (p.action === 'move') return json_(move_(p.id, p.to));
    return json_({ error: 'ação desconhecida' });
  } catch (err) {
    return json_({ error: String((err && err.message) || err) });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function root_() {
  var name = PropertiesService.getScriptProperties().getProperty('ROOT_FOLDER_NAME') || 'RESULTADOS CLIENTES';
  var it = DriveApp.getFoldersByName(name);
  if (!it.hasNext()) throw new Error('Pasta "' + name + '" não encontrada no Drive.');
  var root = it.next();
  if (it.hasNext()) throw new Error('Existe mais de uma pasta chamada "' + name + '" no Drive; deixe só uma.');
  return root;
}

// Só arquivos que estão DIRETO dentro de uma pasta de cliente (não nas subpastas).
function list_() {
  var files = [];
  var clients = root_().getFolders();
  while (clients.hasNext()) {
    var folder = clients.next();
    var it = folder.getFiles();
    while (it.hasNext()) {
      var f = it.next();
      var n = f.getName().toLowerCase();
      if (n.slice(-5) === '.xlsx' || n.slice(-4) === '.csv') {
        files.push({ id: f.getId(), name: f.getName(), folder: folder.getName() });
      }
    }
  }
  return { files: files };
}

// Garante que o arquivo pedido está mesmo dentro da pasta raiz (nada de ler outros arquivos do Drive).
function assertInRoot_(file) {
  var rootId = root_().getId();
  var parents = file.getParents();
  while (parents.hasNext()) {
    var clientFolder = parents.next();
    var up = clientFolder.getParents();
    while (up.hasNext()) {
      if (up.next().getId() === rootId) return clientFolder;
    }
  }
  throw new Error('Arquivo fora da pasta de resultados.');
}

function get_(id) {
  var file = DriveApp.getFileById(id);
  assertInRoot_(file);
  return { name: file.getName(), base64: Utilities.base64Encode(file.getBlob().getBytes()) };
}

function move_(id, to) {
  if (ARQUIVOS.indexOf(to) < 0) throw new Error('Destino inválido.');
  var file = DriveApp.getFileById(id);
  var clientFolder = assertInRoot_(file);
  var sub = clientFolder.getFoldersByName(to);
  var target = sub.hasNext() ? sub.next() : clientFolder.createFolder(to);
  file.moveTo(target);
  return { ok: true };
}
