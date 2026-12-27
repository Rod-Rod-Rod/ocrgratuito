// Limpia la imagen antes de leerla y descarta lo que no parece texto
const CDN = 'https://cdn.jsdelivr.net/npm';
// Con más manchas que estas es una foto con grano y no conviene compararlas todas
const MUCHAS = 4000;
const motores = {};
let alAvanzar = () => {};

function abrirMotor(idioma) {
    motores[idioma] ??= Tesseract.createWorker(idioma, 1, {
        workerPath: `${CDN}/tesseract.js@5.1.1/dist/worker.min.js`,
        logger: ({ status, progress }) => { if (status === 'recognizing text') alAvanzar(progress); }
    }).catch((error) => {
        delete motores[idioma];
        throw error;
    });
    return motores[idioma];
}

async function leer(idioma, lienzo, modo) {
    const motor = await abrirMotor(idioma);
    await motor.setParameters({ tessedit_pageseg_mode: modo });
    return (await motor.recognize(lienzo)).data;
}

function crearLienzo(ancho, alto) {
    const lienzo = document.createElement('canvas');
    lienzo.width = ancho;
    lienzo.height = alto;
    const ctx = lienzo.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, ancho, alto);
    ctx.imageSmoothingQuality = 'high';
    return ctx;
}

// Las capturas chicas se agrandan y las fotos enormes se achican
async function abrirImagen(archivo) {
    const mapa = await createImageBitmap(archivo);
    const lado = Math.max(mapa.width, mapa.height);
    const escala = Math.min(3, Math.max(1, 2400 / lado), 2800 / lado);
    const ctx = crearLienzo(Math.round(mapa.width * escala), Math.round(mapa.height * escala));
    ctx.drawImage(mapa, 0, 0, ctx.canvas.width, ctx.canvas.height);
    mapa.close();
    return { ctx, escala };
}

// Color más común alrededor de cada celda: es el fondo, aunque sea un botón o una sombra
function buscarFondo({ data, width, height }, celda, radio) {
    const columnas = Math.ceil(width / celda);
    const filas = Math.ceil(height / celda);
    const fondo = new Uint8ClampedArray(columnas * filas * 3);
    const paso = Math.max(1, Math.round(radio / 10));
    const cuenta = new Uint16Array(256);
    for (let fila = 0; fila < filas; fila++) {
        for (let columna = 0; columna < columnas; columna++) {
            const cx = Math.min(width - 1, Math.round((columna + 0.5) * celda));
            const cy = Math.min(height - 1, Math.round((fila + 0.5) * celda));
            for (let canal = 0; canal < 3; canal++) {
                cuenta.fill(0);
                let total = 0;
                for (let y = Math.max(0, cy - radio); y <= Math.min(height - 1, cy + radio); y += paso) {
                    for (let x = Math.max(0, cx - radio); x <= Math.min(width - 1, cx + radio); x += paso) {
                        cuenta[data[(y * width + x) * 4 + canal]]++;
                        total++;
                    }
                }
                let valor = 0;
                for (let suma = cuenta[0]; suma * 2 < total; suma += cuenta[valor]) valor++;
                fondo[(fila * columnas + columna) * 3 + canal] = valor;
            }
        }
    }
    return { fondo, columnas };
}

// Deja las letras negras sobre blanco, sin importar sus colores
function sacarTinta(ctx, escala, radioBase) {
    const { width, height } = ctx.canvas;
    const imagen = ctx.getImageData(0, 0, width, height);
    const { data } = imagen;
    const celda = Math.max(4, Math.round(4 * escala));
    const { fondo, columnas } = buscarFondo(imagen, celda, Math.round(radioBase * escala));
    const tinta = new Uint8ClampedArray(width * height);
    for (let y = 0, i = 0; y < height; y++) {
        const fila = Math.floor(y / celda) * columnas;
        for (let x = 0; x < width; x++, i++) {
            const f = (fila + Math.floor(x / celda)) * 3;
            tinta[i] = 1.6 * Math.max(
                Math.abs(data[i * 4] - fondo[f]),
                Math.abs(data[i * 4 + 1] - fondo[f + 1]),
                Math.abs(data[i * 4 + 2] - fondo[f + 2])
            );
        }
    }
    return { tinta, width, height };
}

// El grano de una foto deja tinta por todas partes, no solo en las letras
function tieneGrano({ tinta }) {
    let suma = 0;
    let total = 0;
    for (let i = 0; i < tinta.length; i += 7) {
        if (tinta[i] > 14) suma++;
        total++;
    }
    return suma / total > 0.4;
}

function suavizar(ctx) {
    const { width, height } = ctx.canvas;
    const mitad = crearLienzo(Math.round(width / 2), Math.round(height / 2));
    mitad.drawImage(ctx.canvas, 0, 0, mitad.canvas.width, mitad.canvas.height);
    const tercio = crearLienzo(Math.round(width / 3), Math.round(height / 3));
    tercio.drawImage(mitad.canvas, 0, 0, tercio.canvas.width, tercio.canvas.height);
    ctx.drawImage(tercio.canvas, 0, 0, width, height);
}

// Manchas de tinta conectadas
function buscarManchas({ tinta, width, height }) {
    const vista = new Uint8Array(tinta.length);
    const cola = new Int32Array(tinta.length);
    const manchas = [];
    for (let inicio = 0; inicio < tinta.length; inicio++) {
        if (vista[inicio] || tinta[inicio] < 90) continue;
        let fin = 1;
        let x0 = width, x1 = 0, y0 = height, y1 = 0;
        cola[0] = inicio;
        vista[inicio] = 1;
        for (let k = 0; k < fin; k++) {
            const i = cola[k];
            const x = i % width;
            const y = (i - x) / width;
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
            for (let dy = -1; dy <= 1; dy++) {
                for (let dx = -1; dx <= 1; dx++) {
                    const n = i + dy * width + dx;
                    if (x + dx < 0 || x + dx >= width || n < 0 || n >= tinta.length) continue;
                    if (!vista[n] && tinta[n] >= 90) {
                        vista[n] = 1;
                        cola[fin++] = n;
                    }
                }
            }
        }
        manchas.push({ x0, x1, y0, y1, ancho: x1 - x0 + 1, alto: y1 - y0 + 1, area: fin, puntos: cola.slice(0, fin) });
    }
    return manchas;
}

function dibujarTinta({ tinta, width, height }) {
    const ctx = crearLienzo(width, height);
    const imagen = ctx.createImageData(width, height);
    for (let i = 0; i < tinta.length; i++) {
        imagen.data[i * 4] = imagen.data[i * 4 + 1] = imagen.data[i * 4 + 2] = 255 - tinta[i];
        imagen.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(imagen, 0, 0);
    return ctx.canvas;
}

const mediana = (lista) => [...lista].sort((a, b) => a - b)[lista.length >> 1] ?? 0;

function borrar(mapa, { puntos }) {
    const { tinta, width } = mapa;
    // También el borde suave que rodea a la mancha
    for (const i of puntos) {
        for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
                const n = i + dy * width + dx;
                if (n >= 0 && n < tinta.length) tinta[n] = 0;
            }
        }
    }
}

function taparZona({ tinta, width }, { x0, x1, y0, y1 }) {
    const borde = 3;
    for (let y = Math.max(0, y0 - borde); y <= y1 + borde; y++) {
        tinta.fill(0, y * width + Math.max(0, x0 - borde), y * width + Math.min(width, x1 + borde + 1));
    }
}

// Borra todo menos las manchas dadas y su borde suave
function dejarSolo(mapa, manchas) {
    const { tinta, width } = mapa;
    const limpia = new Uint8ClampedArray(tinta.length);
    for (const { puntos } of manchas) {
        for (const i of puntos) {
            for (let dy = -2; dy <= 2; dy++) {
                for (let dx = -2; dx <= 2; dx++) {
                    const n = i + dy * width + dx;
                    limpia[n] = tinta[n];
                }
            }
        }
    }
    mapa.tinta = limpia;
}

// Quita barras, marcos y puntitos sueltos
function quitarAdornos(mapa, todas, escala) {
    const manchas = todas.filter((m) => m.area >= 1.5 * escala * escala);
    const revisarSombras = manchas.length < MUCHAS;
    const letra = mediana(manchas.filter((m) => m.alto > 5 * escala && m.ancho < m.alto * 2).map((m) => m.alto));
    for (const m of manchas) m.fuerza = m.puntos.reduce((suma, i) => suma + mapa.tinta[i], 0) / m.area;
    const fuerte = mediana(manchas.filter((m) => m.alto > 5 * escala).map((m) => m.fuerza));
    const quedan = manchas.filter((m) => {
        // Una esquina de botón es tenue y no tiene letras parecidas al lado
        const sombra = revisarSombras && m.fuerza < fuerte * 0.8 && (m.alto > letra * 1.6 || (m.alto > letra * 0.5 && !manchas.some((o) => o !== m
            && Math.abs(o.fuerza - m.fuerza) < fuerte * 0.15
            && o.alto > letra * 0.5 && o.alto < letra * 1.6
            && Math.min(o.y1, m.y1) > Math.max(o.y0, m.y0)
            && Math.max(o.x0 - m.x1, m.x0 - o.x1) < letra)));
        const relleno = m.area / (m.ancho * m.alto);
        // Una palabra con las letras pegadas también es larga, pero tiene huecos
        const macizo = relleno > 0.7 || Math.min(m.ancho, m.alto) < letra * 0.4 || m.ancho > m.alto * 20;
        const barra = macizo && (m.ancho > m.alto * 5 || m.alto > m.ancho * 12) && Math.max(m.ancho, m.alto) > letra * 2.2;
        const marco = m.alto > letra * 1.3 && ((relleno < 0.16 && m.ancho > letra * 2) || (relleno < 0.25 && m.ancho > letra * 5));
        return !(barra || marco || sombra);
    });
    dejarSolo(mapa, quedan);
    return quedan;
}

// Junta cada letra con su tilde o su punto
function juntarLetras(manchas) {
    const letras = [];
    for (const m of [...manchas].sort((a, b) => b.alto - a.alto)) {
        const base = letras.find((l) => {
            const comun = Math.min(l.x1, m.x1) - Math.max(l.x0, m.x0);
            const hueco = Math.max(l.y0 - m.y1, m.y0 - l.y1);
            return comun > Math.min(l.x1 - l.x0, m.x1 - m.x0) * 0.5 && hueco < l.cuerpo * 0.4;
        });
        if (!base) {
            letras.push({ x0: m.x0, x1: m.x1, y0: m.y0, y1: m.y1, base: m.y1, cuerpo: m.alto, partes: [m] });
            continue;
        }
        base.x0 = Math.min(base.x0, m.x0);
        base.x1 = Math.max(base.x1, m.x1);
        base.y0 = Math.min(base.y0, m.y0);
        base.y1 = Math.max(base.y1, m.y1);
        base.partes.push(m);
    }
    return letras;
}

// Prueba inclinaciones hasta que las letras queden apiladas en renglones
function medirInclinacion(manchas) {
    const letra = mediana(manchas.map((m) => m.alto));
    const bases = manchas.filter((m) => m.alto > letra * 0.6 && m.alto < letra * 2);
    if (bases.length < 15) return 0;
    const puntaje = (grados) => {
        const angulo = grados * Math.PI / 180;
        const filas = {};
        for (const m of bases) {
            const fila = Math.round((m.y1 * Math.cos(angulo) - (m.x0 + m.x1) / 2 * Math.sin(angulo)) / (letra * 0.2));
            filas[fila] = (filas[fila] ?? 0) + 1;
        }
        return Object.values(filas).reduce((suma, n) => suma + n * n, 0);
    };
    let mejor = 0;
    let record = puntaje(0) * 1.15;
    for (let grados = -12; grados <= 12; grados += 0.25) {
        const valor = puntaje(grados);
        if (valor > record) [mejor, record] = [grados, valor];
    }
    return mejor;
}

function enderezar(ctx, grados) {
    const { width, height } = ctx.canvas;
    const nuevo = crearLienzo(width, height);
    // El fondo se estira para que no aparezcan esquinas blancas
    nuevo.drawImage(ctx.canvas, 0, 0);
    nuevo.translate(width / 2, height / 2);
    nuevo.rotate(-grados * Math.PI / 180);
    nuevo.drawImage(ctx.canvas, -width / 2, -height / 2);
    return nuevo;
}

// Renglones con letras sueltas y parejas, como una contraseña o un código en cuadritos
function buscarCodigos(letras) {
    const codigos = [];
    const libres = new Set([...letras].sort((a, b) => a.x0 - b.x0));
    for (const primera of libres) {
        const fila = [primera];
        let paso = 0;
        for (const l of libres) {
            const ultima = fila[fila.length - 1];
            if (l.x0 <= ultima.x1) continue;
            const alto = Math.max(...fila.map((f) => f.cuerpo));
            const comun = Math.min(l.y1, ultima.y1) - Math.max(l.y0, ultima.y0);
            if (comun < Math.min(l.y1 - l.y0, ultima.y1 - ultima.y0) * 0.5) continue;
            const salto = (l.x0 + l.x1 - ultima.x0 - ultima.x1) / 2;
            if (paso ? Math.abs(salto - paso) > paso * 0.22 : salto > alto * 4) break;
            if (l.x0 - ultima.x1 < alto * 0.45) break;
            paso = paso ? (paso * (fila.length - 1) + salto) / fila.length : salto;
            fila.push(l);
        }
        const alto = Math.max(...fila.map((f) => f.cuerpo));
        if (fila.length < 5 || paso < alto * 1.1) continue;
        fila.forEach((l) => libres.delete(l));
        codigos.push({ letras: fila, alto });
    }
    return codigos;
}

// Lee un código letra por letra: el diccionario de español inventa palabras donde no hay
async function leerCodigo(origen, { letras, alto }) {
    const arriba = Math.min(...letras.map((l) => l.y0)) - 4;
    const altura = Math.max(...letras.map((l) => l.y1)) + 4 - arriba;
    const zoom = 36 / alto;
    const separacion = 6;
    const armar = (lista) => {
        const anchos = lista.map((l) => (l.x1 - l.x0 + 3) * zoom);
        const ctx = crearLienzo(anchos.reduce((a, b) => a + b + separacion, 60), altura * zoom + 40);
        let x = 30;
        lista.forEach((l, i) => {
            ctx.drawImage(origen, l.x0 - 1, arriba, l.x1 - l.x0 + 3, altura, x, 20, anchos[i], altura * zoom);
            x += anchos[i] + separacion;
        });
        return ctx.canvas;
    };

    const votos = letras.map(() => ({}));
    const votar = (i, letra, peso) => { votos[i][letra] = (votos[i][letra] ?? 0) + peso; };
    const renglon = armar(letras);
    for (const idioma of ['eng', 'spa']) {
        const linea = [...(await leer(idioma, renglon, '7')).text.replace(/\s/g, '')];
        if (linea.length === letras.length) linea.forEach((letra, i) => votar(i, letra, idioma === 'eng' ? 80 : 50));
        for (let i = 0; i < letras.length; i++) {
            const { text, confidence } = await leer(idioma, armar([letras[i]]), '10');
            const leida = [...text.trim()];
            if (leida.length !== 1) continue;
            // El inglés no conoce tildes ni eñes, así que ahí manda el español
            const conTilde = idioma === 'spa' && /[áéíóúüñ]/i.test(leida[0]);
            votar(i, leida[0], confidence * (conTilde ? 1.6 : 1));
        }
    }
    const elegidas = votos.map((v) => Object.keys(v).sort((a, b) => v[b] - v[a])[0] ?? '?');
    return corregirCeros(corregirForma(elegidas, letras), letras, votos, origen);
}

// Cero con punto o raya: lados y centro con tinta, esquinas vacías
function esCeroMarcado(origen, { x0, x1, y0, y1 }) {
    const ancho = x1 - x0 + 1;
    const alto = y1 - y0 + 1;
    const { data } = origen.getContext('2d').getImageData(x0, y0, ancho, alto);
    const tinta = (desdeX, hastaX, desdeY, hastaY, juntar) => {
        const valores = [];
        for (let y = Math.floor(desdeY * alto); y < hastaY * alto; y++) {
            for (let x = Math.floor(desdeX * ancho); x < hastaX * ancho; x++) valores.push(1 - data[(y * ancho + x) * 4] / 255);
        }
        return juntar === 'max' ? Math.max(...valores) : valores.reduce((a, b) => a + b, 0) / valores.length;
    };
    const lados = [0.3, 0.5, 0.7].every((y) => tinta(0, 0.22, y - 0.03, y + 0.03, 'max') > 0.6
        && tinta(0.78, 1, y - 0.03, y + 0.03, 'max') > 0.6);
    const esquinas = [[0, 0], [0.9, 0], [0, 0.94], [0.9, 0.94]].every(([x, y]) => tinta(x, x + 0.1, y, y + 0.06) < 0.5);
    return lados && esquinas && tinta(0.38, 0.62, 0.38, 0.62) > 0.35;
}

// Distingue O, o y 0. Si el dibujo no alcanza para saberlo, avisa que hay duda
function corregirCeros(elegidas, letras, votos, origen) {
    const proporcion = ({ x0, x1, y0, y1 }) => (x1 - x0 + 1) / (y1 - y0 + 1);
    const redonda = (letra) => /[O0Øø]/.test(letra);
    const mayuscula = mediana(letras.filter((_, i) => /[A-NPR-Z1-9]/.test(elegidas[i])).map((l) => l.cuerpo));
    const chica = (l) => mayuscula && l.cuerpo < mayuscula * 0.88;
    // Solo donde algún intento leyó algo redondo, para no tocar un 8 o una w
    const marcada = letras.map((l, i) => !chica(l) && (/[O0ØøQ]/.test(elegidas[i]) || '0' in votos[i]) && esCeroMarcado(origen, l));

    // En letra de ancho fijo la M se aprieta y la I se ensancha, y ahí la O también es angosta
    let fija = marcada.includes(true) ? 1 : 0;
    elegidas.forEach((letra, i) => {
        if (/[MW]/.test(letra)) fija += proporcion(letras[i]) < 0.95 ? 1 : -1;
        if (/[Iil]/.test(letra)) fija += proporcion(letras[i]) > 0.4 ? 1 : -1;
        if (/[tf]/.test(letra)) fija += proporcion(letras[i]) > 0.52 ? 1 : -1;
    });

    let duda = false;
    const texto = elegidas.map((letra, i) => {
        if (marcada[i]) return '0';
        if (!redonda(letra)) return letra;
        if (chica(letras[i])) return 'o';
        if (proporcion(letras[i]) > 0.77) return 'O';
        if (fija) return fija > 0 ? 'O' : '0';
        duda = true;
        return letra;
    }).join('');
    return { texto, duda };
}

// La forma decide lo que el lector confunde: tildes y mayúsculas que se escriben igual
function corregirForma(elegidas, letras) {
    const altas = letras.filter((_, i) => /[A-PR-Z\d]/.test(elegidas[i]) && !/[CJOSUVWXZ]/.test(elegidas[i]));
    const suelo = mediana(altas.map((l) => l.y1));
    const mayuscula = mediana(altas.map((l) => l.cuerpo));
    return elegidas.map((letra, i) => {
        const { cuerpo, partes, y0 } = letras[i];
        const alta = mayuscula && cuerpo > mayuscula * 0.88;
        // Una mayúscula con tilde sobresale del renglón
        const sobresale = mayuscula && suelo - y0 > mayuscula * 1.15;
        const marca = sobresale || partes.some((m) => m.y1 < partes[0].y0);
        if (mayuscula && /[cosuvwxz]/i.test(letra)) letra = alta ? letra.toUpperCase() : letra.toLowerCase();
        if (!marca) return letra;
        if (/[ijl]/.test(letra)) return letra !== 'j' && sobresale ? 'Í' : letra;
        const pares = { a: 'á', e: 'é', o: 'ó', u: 'ú', n: 'ñ', A: 'Á', E: 'É', I: 'Í', O: 'Ó', U: 'Ú', N: 'Ñ' };
        return pares[letra] ?? letra;
    });
}

// Descarta los garabatos que salen de íconos y dibujos
function limpiarRenglones(data) {
    const renglones = [];
    for (const { words, bbox, paragraph } of data.lines) {
        const palabras = words.filter(({ text, confidence }, i) => {
            if (/[\p{L}\d]{2}/u.test(text)) return confidence > 35;
            if (/[\p{L}\d]/u.test(text)) return confidence > 60;
            return confidence > (i === 0 && /^[-•*]$/.test(text) ? 40 : 75);
        });
        const texto = palabras.map((p) => p.text).join(' ').replace(/^[®©] /, '');
        const signos = texto.match(/[\p{L}\d]/gu)?.length ?? 0;
        const seguro = palabras.reduce((suma, p) => suma + p.confidence, 0) / palabras.length;
        if (!signos || (signos === 1 && seguro < 90)) continue;
        renglones.push({
            texto,
            seguro,
            x0: palabras[0].bbox.x0,
            x1: palabras[palabras.length - 1].bbox.x1,
            y0: bbox.y0,
            y1: bbox.y1,
            primera: palabras[0].bbox.x1 - palabras[0].bbox.x0
        });
    }
    // Una viñeta sola casi siempre es un ícono
    const conVineta = renglones.filter((r) => /^[-•*] /.test(r.texto));
    if (conVineta.length === 1) conVineta[0].texto = conVineta[0].texto.slice(2);
    return renglones;
}

const seTocan = (a, b) => Math.min(a.x1, b.x1) > Math.max(a.x0, b.x0)
    && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > Math.min(a.y1 - a.y0, b.y1 - b.y0) * 0.4;

// Pone el renglón debajo del que tiene encima, o lo pega al que sigue en la misma línea
function insertar(renglones, nuevo) {
    const alto = nuevo.y1 - nuevo.y0;
    const vecino = !nuevo.codigo && renglones.find((r) => !r.codigo
        && Math.min(r.y1, nuevo.y1) - Math.max(r.y0, nuevo.y0) > Math.min(r.y1 - r.y0, alto) * 0.6
        && Math.max(r.x0 - nuevo.x1, nuevo.x0 - r.x1) < alto);
    if (vecino) {
        vecino.texto = nuevo.x0 < vecino.x0 ? `${nuevo.texto} ${vecino.texto}` : `${vecino.texto} ${nuevo.texto}`;
        for (const lado of ['x0', 'y0']) vecino[lado] = Math.min(vecino[lado], nuevo[lado]);
        for (const lado of ['x1', 'y1']) vecino[lado] = Math.max(vecino[lado], nuevo[lado]);
        return;
    }
    const medio = (r) => (r.y0 + r.y1) / 2;
    const lugar = renglones.findIndex((r) => (medio(r) > medio(nuevo) && r.x0 < nuevo.x1 && r.x1 > nuevo.x0)
        || (Math.abs(medio(r) - medio(nuevo)) < alto / 2 && r.x0 > nuevo.x1));
    renglones.splice(lugar < 0 ? renglones.length : lugar, 0, nuevo);
}

// Cada renglón que encuentran las dos lecturas se queda con la más segura
function combinar(uno, dos) {
    const final = [...uno];
    for (const nuevo of dos) {
        const choques = final.filter((r) => seTocan(r, nuevo));
        if (!choques.length) {
            if (nuevo.seguro > 60) insertar(final, nuevo);
            continue;
        }
        const largo = choques.reduce((suma, r) => suma + r.texto.length, 0);
        const puntos = choques.reduce((suma, r) => suma + r.seguro * r.texto.length, 0);
        if (choques.some((r) => r.codigo) || nuevo.seguro * nuevo.texto.length <= puntos * 1.03 || nuevo.seguro < puntos / largo - 5) continue;
        final.splice(final.indexOf(choques[0]), 1, nuevo);
        for (const r of choques.slice(1)) final.splice(final.indexOf(r), 1);
    }
    return final;
}

// Une los renglones que se cortaron por falta de espacio y respeta los demás
function armarTexto(renglones) {
    let texto = '';
    const saltos = renglones.slice(1).map((r, i) => r.y1 - renglones[i].y1).filter((salto) => salto > 0);
    const salto = mediana(saltos);
    renglones.forEach((r, i) => {
        const antes = renglones[i - 1];
        if (!antes) return void (texto = r.texto);
        const alto = Math.max(antes.y1 - antes.y0, r.y1 - r.y0);
        const cerca = r.y0 - antes.y1 < alto * 0.8 && r.y0 > antes.y0;
        const vecinos = renglones.filter((v) => Math.abs(v.x0 - r.x0) < alto && Math.abs(v.y0 - r.y0) < alto * 12);
        const derecha = Math.max(...vecinos.map((v) => v.x1));
        const lleno = antes.x1 + r.primera + alto * 0.3 > derecha && antes.texto.length > 25;
        const sigue = cerca && lleno && Math.abs(antes.x0 - r.x0) < alto && !(/[.:!?]$/.test(antes.texto) && /^[\p{Lu}\d¿¡]/u.test(r.texto)) && !antes.codigo && !r.codigo && !/^([-•*]|\d+[.)])\s/.test(r.texto);
        if (sigue) texto += ` ${r.texto}`;
        else texto += (r.y1 - antes.y1 > Math.max(salto * 1.4, alto * 1.9) ? '\n\n' : '\n') + r.texto;
    });
    return texto;
}

async function leerTexto(archivo, avisar) {
    let { ctx, escala } = await abrirImagen(archivo);
    let suave = false;
    const limpiar = (radio) => {
        let mapa = sacarTinta(ctx, escala, radio);
        if (!suave && tieneGrano(mapa)) {
            suave = true;
            suavizar(ctx);
            mapa = sacarTinta(ctx, escala, radio);
        }
        mapa.manchas = quitarAdornos(mapa, buscarManchas(mapa), escala);
        return mapa;
    };

    // Una pasada para letra normal y otra para letras grandes
    let chica = limpiar(14);
    const grados = medirInclinacion(chica.manchas);
    if (Math.abs(grados) >= 0.75) {
        ctx = enderezar(ctx, grados);
        chica = limpiar(14);
    }
    const mapas = [chica, limpiar(90)];
    const origen = dibujarTinta(mapas[0]);
    const codigos = chica.manchas.length < MUCHAS ? buscarCodigos(juntarLetras(chica.manchas)) : [];
    for (const { letras } of codigos) for (const { partes } of letras) partes.forEach((m) => borrar(mapas[0], m));

    alAvanzar = (parte) => avisar(parte * 0.45);
    const normal = limpiarRenglones(await leer('spa+eng', dibujarTinta(mapas[0]), '3'));

    // Lo que quedó sin leer se busca como texto suelto: botones, etiquetas
    let nuevos = [...normal];
    for (let vuelta = 0; vuelta < 3; vuelta++) {
        for (const r of nuevos) taparZona(chica, r);
        const sueltas = chica.manchas.filter((m) => m.alto > 5 * escala && chica.tinta[m.puntos[m.area >> 1]] > 0);
        if (sueltas.length < 3 || sueltas.length > MUCHAS) break;
        nuevos = limpiarRenglones(await leer('spa+eng', dibujarTinta(chica), '11')).filter((r) => r.seguro > 60);
        if (!nuevos.length) break;
        for (const r of nuevos) insertar(normal, { ...r });
    }

    alAvanzar = (parte) => avisar(0.45 + parte * 0.45);
    const grande = limpiarRenglones(await leer('spa+eng', dibujarTinta(mapas[1]), '3'));
    alAvanzar = () => {};

    let hayDuda = false;
    for (const codigo of codigos) {
        const { letras } = codigo;
        const { texto, duda } = await leerCodigo(origen, codigo);
        hayDuda ||= duda;
        insertar(normal, {
            texto,
            codigo: true,
            x0: letras[0].x0,
            x1: letras[letras.length - 1].x1,
            y0: Math.min(...letras.map((l) => l.y0)),
            y1: Math.max(...letras.map((l) => l.y1))
        });
    }
    return { texto: armarTexto(combinar(normal, grande)), hayCodigo: codigos.length > 0, hayDuda };
}
