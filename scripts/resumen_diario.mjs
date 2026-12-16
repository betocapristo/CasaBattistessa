// Resumen diario de la obra: lee respaldo.json (cifrado), arma el resumen del día y lo envía por correo.
// Variables: CLAVE (clave del propietario), SMTP_USER, SMTP_PASS, MAIL_TO; opcionales: FECHA (AAAA-MM-DD), DRY=1 (solo imprime).
import {readFileSync} from 'node:fs';
import {webcrypto as wc} from 'node:crypto';

const E = process.env, b = s => Uint8Array.from(Buffer.from(s, 'base64'));
const fmt = n => Math.round(+n || 0).toLocaleString('es-AR');
const mUSD = n => 'US$ ' + fmt(n), mARS = n => '$ ' + fmt(n), moneyM = (n, m) => (m === 'USD' ? mUSD(n) : mARS(n));
const DSEMF = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

if (!E.CLAVE) { console.error('Falta el secreto CLAVE.'); process.exit(1); }
const env = JSON.parse(readFileSync(new URL('../respaldo.json', import.meta.url), 'utf8'));
const km = await wc.subtle.importKey('raw', new TextEncoder().encode(E.CLAVE.normalize('NFC').trim()), 'PBKDF2', false, ['deriveKey']);
const key = await wc.subtle.deriveKey({name: 'PBKDF2', salt: b(env.salt), iterations: 200000, hash: 'SHA-256'}, km, {name: 'AES-GCM', length: 256}, false, ['decrypt']);
let S;
try { S = JSON.parse(new TextDecoder().decode(await wc.subtle.decrypt({name: 'AES-GCM', iv: b(env.iv)}, key, b(env.ct)))); }
catch (e) { console.error('No se pudo descifrar el respaldo: revisá que el secreto CLAVE sea la clave del propietario.'); process.exit(1); }

// Fecha a resumir: día (hora Argentina) de hace 60 minutos, para tolerar demoras de GitHub pasada la medianoche.
const ART = d => new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit'}).format(d);
const f = E.FECHA || ART(new Date(Date.now() - 60 * 60000));
const dn = new Date(f + 'T12:00:00Z').getUTCDay(), cab = `${DSEMF[dn]} ${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}`;

const tcObra = S.obra?.tc || 1, conv = (m, mon, tc, to) => mon === to ? m : (to === 'ARS' ? m * (tc || tcObra) : m / (tc || tcObra));
const ingresos = S.ingresos || [], egresos = S.egresos || [], cambios = S.cambios || [], gremios = S.gremios || [];
const gN = id => (gremios.find(x => x.id === id) || {}).nombre || '';
const suma = l => { const t = {}; l.forEach(x => { t[x.moneda] = (t[x.moneda] || 0) + (+x.importe || 0); }); const k = Object.keys(t).sort().reverse(); return k.length ? k.map(m => moneyM(t[m], m)).join(' + ') : '$ 0'; };

const delDia = l => l.filter(x => x.fecha === f);
const apo = delDia(ingresos), egr = delDia(egresos), cmb = delDia(cambios);
const apoR = apo.filter(i => i.estado === 'Recibido'), apoP = apo.filter(i => i.estado !== 'Recibido');
const egP = egr.filter(e => e.estado === 'Pagado'), egN = egr.filter(e => e.estado !== 'Pagado');

// Caja al cierre del día (misma lógica que el Cierre de caja de la app)
let cA = 0, cU = 0, cArs = 0, cUsd = 0;
ingresos.filter(i => i.estado === 'Recibido' && i.fecha && i.fecha <= f).forEach(i => { if (i.moneda === 'ARS') cA += i.importe; else cU += i.importe; cArs += conv(i.importe, i.moneda, i.tc, 'ARS'); cUsd += conv(i.importe, i.moneda, i.tc, 'USD'); });
egresos.filter(e => e.estado === 'Pagado' && e.fecha && e.fecha <= f).forEach(e => { if (e.moneda === 'ARS') cA -= e.importe; else cU -= e.importe; cArs -= conv(e.importe, e.moneda, e.tc, 'ARS'); cUsd -= conv(e.importe, e.moneda, e.tc, 'USD'); });
cambios.filter(x => x.fecha && x.fecha <= f).forEach(x => { const sg = x.tipo === 'Venta de USD' ? -1 : 1; cU += sg * x.usd; cA -= sg * x.ars; });

const lAp = i => [i.aportante, i.concepto].filter(Boolean).join(' · ') || 'Aporte', lEg = e => [e.proveedor, e.concepto].filter(Boolean).join(' · ') || 'Egreso';
const txt = [`RESUMEN DEL DÍA · ${cab}`, S.obra?.nombre || '', '',
  `APORTES (${apo.length})`, ...(apo.length ? apo.map(i => `• ${lAp(i)} — ${moneyM(i.importe, i.moneda)} (${i.estado})`) : ['• Sin aportes']), '',
  `EGRESOS (${egr.length})`, ...(egr.length ? egr.map(e => `• ${lEg(e)}${gN(e.gremioId) ? ' [' + gN(e.gremioId) + ']' : ''} — ${moneyM(e.importe, e.moneda)} (${e.estado})`) : ['• Sin egresos']), '',
  ...(cmb.length ? [`COMPRA / VENTA DE DÓLARES (${cmb.length})`, ...cmb.map(x => `• ${x.tipo}: US$ ${fmt(x.usd)} a $${fmt(x.tc)} = $ ${fmt(x.ars)}`), ''] : []),
  'TOTALES DEL DÍA', `• Aportes recibidos: ${suma(apoR)}`, `• Egresos pagados: ${suma(egP)}`,
  ...(apoP.length ? [`• Aportes pendientes: ${suma(apoP)}`] : []), ...(egN.length ? [`• Egresos pendientes: ${suma(egN)}`] : []), '',
  'CAJA AL CIERRE DEL DÍA', `• Pesos: ${mARS(cA)}`, `• Dólares: ${mUSD(cU)}`, `• Saldo de caja: ${mARS(cArs)} (${mUSD(cUsd)})`,
  '', `Respaldo de datos: ${S.actualizado || 'sin fecha'}`].join('\n');

console.log(txt);
if (E.DRY) process.exit(0);
for (const k of ['SMTP_USER', 'SMTP_PASS', 'MAIL_TO']) if (!E[k]) { console.error('Falta el secreto ' + k + '.'); process.exit(1); }
const nodemailer = (await import('nodemailer')).default;
const tr = nodemailer.createTransport({host: E.SMTP_HOST || 'smtp.gmail.com', port: +(E.SMTP_PORT || 465), secure: true, auth: {user: E.SMTP_USER, pass: E.SMTP_PASS}});
const esc = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
await tr.sendMail({from: `"Control de obra" <${E.SMTP_USER}>`, to: E.MAIL_TO, subject: `Resumen diario de obra · ${cab}`, text: txt, html: `<pre style="font:14px/1.5 system-ui,sans-serif;white-space:pre-wrap">${esc(txt)}</pre>`});
console.log('Correo enviado a', E.MAIL_TO);
