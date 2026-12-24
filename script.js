const $ = (id) => document.getElementById(id);
const zona = $('zona');
const imagenMostrada = $('imagenMostrada');
const resultado = $('resultado');

let imagenElegida = null;
let ocupado = false;

function decir(texto, clase = '') {
    $('estado').textContent = texto;
    document.body.classList.toggle('ocupado', clase === 'ocupado');
    document.body.classList.toggle('falla', clase === 'falla');
}

function avanzar(parte) {
    $('progreso').style.clipPath = `inset(0 ${100 - parte * 100}% 0 0)`;
}

function actualizarBotones() {
    $('convertir').disabled = !imagenElegida || ocupado;
    $('quitar').disabled = !imagenElegida || ocupado;
    $('copiar').disabled = !resultado.value || ocupado;
}

// Imagen: elegida, pegada o arrastrada
function mostrarImagen(archivo) {
    if (ocupado) return;
    if (!archivo?.type.startsWith('image/')) return decir('Eso no es una imagen', 'falla');
    URL.revokeObjectURL(imagenMostrada.src);
    imagenElegida = archivo;
    imagenMostrada.src = URL.createObjectURL(archivo);
    imagenMostrada.hidden = false;
    $('vacio').hidden = true;
    avanzar(0);
    decir('Imagen lista');
    actualizarBotones();
}

function quitarImagen() {
    URL.revokeObjectURL(imagenMostrada.src);
    imagenElegida = null;
    imagenMostrada.removeAttribute('src');
    imagenMostrada.hidden = true;
    $('vacio').hidden = false;
    $('imagenInput').value = '';
    document.body.classList.remove('noche');
    avanzar(0);
    decir('Listo');
    actualizarBotones();
}

async function pegarImagen() {
    try {
        for (const elemento of await navigator.clipboard.read()) {
            const tipo = elemento.types.find((t) => t.startsWith('image/'));
            if (tipo) return mostrarImagen(await elemento.getType(tipo));
        }
        decir('No hay imagen copiada', 'falla');
    } catch {
        decir('Usa Ctrl + V para pegar', 'falla');
    }
}

// Reconoce la carta de Circunferencia comparando una versión de 12 x 12
const CARTA = '8444444444487222111111167111322211167121122122167124c44c4216712135531216711311112116711122221116714554675316712265584216711121112226844444444448';

async function esCarta(imagen) {
    try {
        const mapa = await createImageBitmap(imagen);
        if (Math.abs(mapa.width / mapa.height - 5 / 7) > 0.03) return false;
        const lienzo = document.createElement('canvas');
        lienzo.width = lienzo.height = 12;
        const ctx = lienzo.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(mapa, 0, 0, 12, 12);
        const { data } = ctx.getImageData(0, 0, 12, 12);
        let diferencia = 0;
        [...CARTA].forEach((valor, i) => {
            const gris = (data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2]) / 3;
            diferencia += Math.abs(gris - parseInt(valor, 16) * 17);
        });
        return diferencia / CARTA.length < 22;
    } catch {
        return false;
    }
}

async function leerCarta() {
    const mensaje = 'la bola siempre vuelve';
    document.body.classList.add('noche');
    for (let i = 1; i <= mensaje.length; i++) {
        resultado.value = mensaje.slice(0, i);
        avanzar(i / mensaje.length);
        await new Promise((listo) => setTimeout(listo, 90));
    }
    $('nota').textContent = 'No es una contraseña. Todavía.';
}

async function leerImagen() {
    const { texto, hayCodigo } = await leerTexto(imagenElegida, (parte) => {
        avanzar(parte);
        decir(`Leyendo ${Math.round(parte * 100)}%`, 'ocupado');
    });
    resultado.value = texto;
    if (hayCodigo) $('nota').textContent = 'Hay un código o contraseña. Revisa letras parecidas, como O y 0.';
}

async function convertirImagen() {
    if (!imagenElegida || ocupado) return;
    ocupado = true;
    document.body.classList.remove('noche');
    $('nota').textContent = '';
    resultado.value = '';
    avanzar(0);
    decir('Preparando', 'ocupado');
    actualizarBotones();
    try {
        if (await esCarta(imagenElegida)) await leerCarta();
        else await leerImagen();
        avanzar(1);
        decir(resultado.value ? 'Terminado' : 'No encontré texto');
    } catch (error) {
        console.error(error);
        avanzar(0);
        decir('No se pudo leer. Prueba otra vez', 'falla');
    }
    ocupado = false;
    actualizarBotones();
}

async function copiarTexto() {
    try {
        await navigator.clipboard.writeText(resultado.value);
        decir('Texto copiado');
    } catch {
        resultado.select();
        decir('Cópialo con Ctrl + C', 'falla');
    }
}

$('imagenInput').addEventListener('change', (e) => { if (e.target.files[0]) mostrarImagen(e.target.files[0]); });
$('pegar').addEventListener('click', pegarImagen);
$('quitar').addEventListener('click', quitarImagen);
$('convertir').addEventListener('click', convertirImagen);
$('copiar').addEventListener('click', copiarTexto);
resultado.addEventListener('input', actualizarBotones);

document.addEventListener('paste', (e) => {
    const imagen = [...e.clipboardData.files].find((archivo) => archivo.type.startsWith('image/'));
    if (!imagen) return;
    e.preventDefault();
    mostrarImagen(imagen);
});

// Se puede soltar en cualquier parte de la página
document.addEventListener('dragover', (e) => {
    e.preventDefault();
    zona.classList.add('encima');
});
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) zona.classList.remove('encima'); });
document.addEventListener('drop', (e) => {
    e.preventDefault();
    zona.classList.remove('encima');
    if (e.dataTransfer.files[0]) mostrarImagen(e.dataTransfer.files[0]);
});

// Barra de tareas
const inicio = $('inicio');
inicio.addEventListener('toggle', () => {
    for (const boton of inicio.querySelectorAll('[data-hace]')) boton.disabled = ocupado || $(boton.dataset.hace).disabled;
});
inicio.addEventListener('click', (e) => {
    const hace = e.target.dataset.hace;
    if (!hace) return;
    inicio.open = false;
    $(hace).click();
});
document.addEventListener('click', (e) => { if (!inicio.contains(e.target)) inicio.open = false; });
document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !inicio.open) return;
    inicio.open = false;
    inicio.querySelector('summary').focus();
});

function ponerHora() {
    $('reloj').textContent = new Date().toLocaleTimeString('es', { hour: 'numeric', minute: '2-digit', hour12: true });
}
ponerHora();
setInterval(ponerHora, 5000);
