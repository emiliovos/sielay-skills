#!/usr/bin/env node
// Limpia una terminal de Claude Code en tmux y la retoma desde su handoff.
// Lo lanza corte-contexto.mjs, desacoplado, desde el gancho Stop. Solo toca una terminal
// libre (sin turno en curso, sin diálogo y con la caja reconocida y vacía) que siga corriendo
// Claude; si no lo está, sale sin mandar teclas y el siguiente fin de turno lo reintenta.
// Antes de teclear y antes del Enter relee el estado del corte y la pantalla: si algo cambió,
// no sigue (y borra con C-u lo que había tecleado).
// Pasos, cada uno confirmado en pantalla: /reload-plugins (la sesión sigue con los plugins
// que cargó al arrancar), /clear, y el prompt de retomar pegado con paste-buffer -p y el
// Enter aparte un segundo después: texto y Enter en una sola ráfaga se toman como pegado
// y se pierden ese Enter y el siguiente. Al confirmar el /clear borra el estado del corte; desde
// ahí el prompt se reintenta aquí mismo y, si no entra, avisa en la línea de estado del pane.
// El resultado queda en la bitácora («limpio» o «limpiar-fallo»).
//
// Uso: node limpiar-terminal.mjs <pane> <handoff> <build_id> <archivo de estado>
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { leer, escribir, bitacora, conControl, promptDeRetomar } from './corte-estado.mjs';

const [pane, handoff, buildId, estado] = process.argv.slice(2);
if (!pane || !handoff || !buildId || !estado || conControl(handoff)) process.exit(2);

const espera = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const tmux = (args, input) => execFileSync('tmux', args,
  { input, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'], timeout: 5000 }).toString();
const prompt = promptDeRetomar(handoff, buildId);

const pantalla = () => tmux(['capture-pane', '-p', '-t', pane]);
const cuenta = (texto) => pantalla().split(texto).length - 1;
const sinBlancos = (s) => s.replace(/[\s\u00a0]/g, '');
// Lo escrito en la caja: lo que hay entre las dos últimas rayas horizontales, sin el texto
// atenuado (la sugerencia que propone Claude Code no está escrito) ni el «❯». Sin las dos
// rayas no se reconoce la caja y da null: no se sabe si hay un borrador, así que no es «vacía».
function caja() {
  const lineas = tmux(['capture-pane', '-e', '-p', '-t', pane])
    .replace(/\x1b\[2m[^\x1b]*/g, '').replace(/\x1b\[[0-9;]*m/g, '').split('\n'); // eslint-disable-line no-control-regex -- ANSI escape sequences start with the ESC control character
  const rayas = lineas.flatMap((l, i) => (/^─{20}/.test(l) ? [i] : []));
  if (rayas.length < 2) return null;
  return sinBlancos(lineas.slice(rayas.at(-2) + 1, rayas.at(-1)).join(' ').replace(/^\s*❯/, ''));
}
// El binario nativo de Claude Code aparece con su versión como nombre de comando.
const corriendoClaude = () => /^(claude|node|\d+\.\d+\.\d+)$/.test(tmux(['display-message', '-p', '-t', pane, '#{pane_current_command}']).trim());
const trabajando = () => /^[·✢✳✶✻✽*] \S+…|esc to interrupt/m.test(pantalla());
const dialogo = () => /Enter to (select|confirm)|Esc to cancel|Do you want to|\(y\/n\)|How is Claude doing/.test(pantalla());
const libre = () => !trabajando() && !dialogo() && caja() === '';

let limpia = false; // ya pasó el /clear
function fallo(motivo) {
  bitacora('limpiar-fallo', { build: buildId, pane, handoff, motivo });
  if (limpia) {
    // Ningún Stop va a llegar en una terminal recién limpiada: el aviso queda hasta que alguien toque una tecla.
    const aviso = `limpiar-terminal: quedó limpia sin retomar (${motivo}). Pega: Retoma desde ${handoff}`;
    try { tmux(['display-message', '-d', '0', '-t', pane, aviso.replace(/#/g, '##')]); } catch { /* queda la bitácora */ }
  }
  // Sin la marca, el siguiente fin de turno lo vuelve a intentar.
  const st = leer(estado);
  if (st) escribir(estado, { ...st, limpiando: null });
  process.exit(1);
}
function hasta(cond, segundos) {
  for (let i = 0; i < segundos; i++) { if (cond()) return true; espera(1000); }
  return cond();
}

// El estado sigue pidiendo limpiar con este mismo handoff.
const vigente = () => leer(estado)?.listo === handoff;
function linea(texto) {
  if (!vigente() || !libre() || !corriendoClaude()) fallo(`la terminal cambió antes de teclear ${texto}`);
  tmux(['send-keys', '-t', pane, '-l', texto]);
  espera(1000);
  if (!vigente() || trabajando() || dialogo() || caja() !== texto || !corriendoClaude()) {
    tmux(['send-keys', '-t', pane, 'C-u']);
    espera(200);
    const sigue = dialogo() || caja()?.includes(texto) !== false;
    fallo(`la terminal cambió con ${texto} en la caja${sigue ? ' y puede seguir tecleado' : ''}`);
  }
  tmux(['send-keys', '-t', pane, 'Enter']);
}

const inicio = sinBlancos(prompt).slice(0, 40);
const pendiente = () => { const c = caja(); return Boolean(c && (c.startsWith(inicio) || c.includes('[Pastedtext'))); };
let enviado = false; // con un Enter ya dado y fuera de la caja, no se vuelve a pegar
// Un intento de pegar y enviar el prompt. Devuelve por qué no se pudo, o null si salió.
function retomar() {
  if (!pendiente()) {
    if (enviado) return null;
    if (!libre() || !corriendoClaude()) return 'la terminal no está libre para el prompt de retomar';
    const buffer = `si-corte-${process.pid}`;
    tmux(['load-buffer', '-b', buffer, '-'], prompt);
    tmux(['paste-buffer', '-p', '-d', '-b', buffer, '-t', pane]);
    espera(1000);
    if (!pendiente()) return 'el prompt de retomar no llegó a la caja';
  }
  for (let i = 0; i < 3 && !dialogo() && pendiente(); i++) {
    tmux(['send-keys', '-t', pane, 'Enter']);
    enviado = true;
    espera(4000);
  }
  return enviado && !pendiente() ? null : 'el prompt de retomar sigue en la caja';
}

try {
  espera(3000);
  if (!corriendoClaude()) fallo('el pane no corre claude');
  if (tmux(['display-message', '-p', '-t', pane, '#{pane_in_mode}']).trim() === '1') tmux(['send-keys', '-t', pane, '-X', 'cancel']);
  // Una sesión quieta no vuelve a disparar el Stop: se espera un rato antes de rendirse.
  if (!hasta(libre, 30)) fallo('la terminal no está libre (turno, diálogo, texto en la caja o caja no reconocida)');

  const recargas = cuenta('Reloaded:');
  linea('/reload-plugins');
  hasta(() => cuenta('Reloaded:') > recargas, 20); // si no confirma, sigue: el /clear igual sirve

  linea('/clear');
  espera(1000);
  if (!hasta(libre, 15) || !corriendoClaude()) fallo('el /clear no se confirmó');
  limpia = true;
  rmSync(estado, { force: true }); // la sesión nueva empieza sin el corte pendiente

  let motivo;
  for (let i = 0; i < 3; i++) {
    if (i) { espera(2000); hasta(() => pendiente() || libre(), 30); }
    try { motivo = retomar(); } catch (e) { motivo = String(e?.message || e).slice(0, 200); }
    if (!motivo) break;
  }
  if (motivo) fallo(motivo);
  bitacora('limpio', { build: buildId, pane, handoff });
} catch (e) {
  fallo(String(e?.message || e).slice(0, 200));
}
