import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

// Límites amplios para imágenes y grabaciones de audio en Base64
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Servir archivos estáticos
app.use(express.static(__dirname));
if (fs.existsSync(path.join(__dirname, 'public'))) {
  app.use(express.static(path.join(__dirname, 'public')));
}

app.get('/', (req, res) => {
  const rootIndex = path.join(__dirname, 'index.html');
  const publicIndex = path.join(__dirname, 'public', 'index.html');
  if (fs.existsSync(rootIndex)) return res.sendFile(rootIndex);
  if (fs.existsSync(publicIndex)) return res.sendFile(publicIndex);
  res.status(404).send('No se encontró el archivo index.html.');
});

// Inicialización del SDK oficial de Google Gen AI (usa GEMINI_API_KEY)
const ai = new GoogleGenAI({});

let archivosCargados = [];

// Detecta la carpeta "documentos" o "documents" y sube los PDFs a Gemini
async function cargarDocumentos() {
  const posiblesCarpetas = [
    path.join(__dirname, 'documentos'),
    path.join(__dirname, 'documents')
  ];

  const carpetasExistentes = posiblesCarpetas.filter(dir => fs.existsSync(dir));

  if (carpetasExistentes.length === 0) {
    console.warn('[AVISO] No se encontró carpeta "documentos" ni "documents". El chat funcionará con búsqueda web y conocimiento general.');
    return;
  }

  for (const carpeta of carpetasExistentes) {
    const archivos = fs.readdirSync(carpeta).filter(f => f.toLowerCase().endsWith('.pdf'));
    if (archivos.length === 0) continue;

    console.log(`Cargando ${archivos.length} PDF(s) desde ${path.basename(carpeta)}...`);

    for (const nombre of archivos) {
      const ruta = path.join(carpeta, nombre);
      try {
        console.log(`Subiendo: ${nombre}...`);
        const subida = await ai.files.upload({
          file: ruta,
          config: { mimeType: 'application/pdf' }
        });

        let estado = await ai.files.get({ name: subida.name });
        while (estado.state === 'PROCESSING') {
          await new Promise(r => setTimeout(r, 2000));
          estado = await ai.files.get({ name: subida.name });
        }

        if (estado.state === 'FAILED') {
          throw new Error(`Falló el procesamiento de ${nombre}`);
        }

        archivosCargados.push(estado);
        console.log(`✓ Documento listo: ${nombre}`);
      } catch (err) {
        console.error(`✗ Error al cargar ${nombre}:`, err.message);
      }
    }
  }

  console.log(`Total: ${archivosCargados.length} documento(s) PDF activos.`);
}

// Endpoint de estado para mostrar en la interfaz
app.get('/api/estado', (req, res) => {
  res.json({
    activo: true,
    documentosCargados: archivosCargados.length
  });
});

// Función auxiliar para extraer MIME y Base64 limpio
function parsearBase64(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const match = dataUrl.match(/^data:([^;]+)(?:;[^,]*)?;base64,(.+)$/);
  if (!match) return null;
  return { mimeType: match[1], data: match[2] };
}

// Endpoint principal del Chat Multimodal
app.post('/api/chat', async (req, res) => {
  try {
    const { mensaje, imagen, audio, historial, modo } = req.body;

    if ((!mensaje || mensaje.trim() === '') && !imagen && !audio) {
      return res.status(400).json({ error: 'Envía un mensaje, un audio o una imagen.' });
    }

    const contents = [];

    // 1. Adjuntar los PDFs oficiales como base de referencia si están cargados
    if (archivosCargados.length > 0) {
      contents.push(
        {
          role: 'user',
          parts: [
            ...archivosCargados.map(f => ({
              fileData: {
                fileUri: f.uri,
                mimeType: f.mimeType
              }
            })),
            {
              text: 'Estos son mis documentos oficiales en PDF sobre Quechua Sureño y Aimara (normas del MINEDU, gramática, vocabulario y saberes andinos). Úsalos como fuente principal cada vez que te pregunte sobre estas lenguas o cultura andina.'
            }
          ]
        },
        {
          role: 'model',
          parts: [
            {
              text: 'Perfecto. Tengo presentes tus documentos oficiales de Quechua Sureño y Aimara como referencia prioritaria, y también puedo conversar contigo de forma natural sobre cualquier otro tema con información verificable.'
            }
          ]
        }
      );
    }

    // 2. Incorporar el historial reciente (últimos 16 mensajes)
    if (Array.isArray(historial)) {
      const recientes = historial.slice(-16);
      for (const turno of recientes) {
        if ((turno.role === 'user' || turno.role === 'model') && turno.text) {
          contents.push({
            role: turno.role,
            parts: [{ text: turno.text }]
          });
        }
      }
    }

    // 3. Construir el turno actual (texto + imagen + audio)
    const partesActuales = [];

    const imgData = parsearBase64(imagen);
    if (imgData) {
      partesActuales.push({
        inlineData: {
          mimeType: imgData.mimeType,
          data: imgData.data
        }
      });
    }

    const audioData = parsearBase64(audio);
    if (audioData) {
      partesActuales.push({
        inlineData: {
          mimeType: audioData.mimeType,
          data: audioData.data
        }
      });
    }

    let promptTexto = mensaje ? mensaje.trim() : '';

    if (modo === 'traductor') {
      if (imagen && !promptTexto) {
        promptTexto = 'Identifica qué aparece en esta imagen y tradúcelo inmediatamente a Español, Quechua Sureño y Aimara (con pronunciación aproximada y breve nota cultural si aplica).';
      } else if (audio && !promptTexto) {
        promptTexto = 'Escucha este audio, transcribe brevemente lo que se dijo y tradúcelo inmediatamente a Español, Quechua Sureño y Aimara.';
      } else {
        promptTexto = `Traduce de forma clara y directa a Español, Quechua Sureño y Aimara (respetando la escritura oficial de los PDFs adjuntos): "${promptTexto}"`;
      }
    } else {
      if (imagen && !promptTexto) {
        promptTexto = 'Analiza esta imagen: identifica qué aparece, explica qué es y dime cómo se llama en Quechua Sureño y en Aimara según los documentos oficiales.';
      } else if (audio && !promptTexto) {
        promptTexto = 'Escucha este mensaje de voz y respóndeme de forma natural, clara y conversacional. Si el audio está en Quechua o Aimara o pide una traducción, respóndelo también en esa lengua.';
      }
    }

    if (promptTexto) {
      partesActuales.push({ text: promptTexto });
    }

    contents.push({
      role: 'user',
      parts: partesActuales
    });

    const systemInstruction = `Eres Yachay, un asistente inteligente, cercano y conversacional.
Reglas de comportamiento:
1. CONVERSACIÓN Y RAZONAMIENTO: Puedes conversar de forma natural sobre cualquier tema (estudios, ciencia, historia, tecnología, vida diaria, etc.), razonando con claridad y precisión.
2. FUENTES VERIFICABLES: Cuando respondas sobre datos actuales, hechos históricos, ciencia o temas generales, apóyate en la búsqueda web para dar información veraz y verificable.
3. QUECHUA SUREÑO Y AIMARA (PRIORIDAD A LOS PDFs): Cuando el usuario pregunte sobre Quechua Sureño, Aimara, traducciones, gramática, ortografía o cultura andina, consulta PRIMERO los documentos PDF del MINEDU adjuntos y respeta estrictamente su escritura oficial (alfabeto trivocálico, consonantes laringalizadas, sufijos). Si un término no aparece en los PDFs, puedes complementar con tu conocimiento aclarando brevemente que es un complemento general.
4. IMÁGENES Y AUDIO: Si recibes una foto, identifica con precisión los elementos y brinda su nombre en Quechua Sureño y Aimara. Si recibes un audio, responde de manera fluida y directa (ideal para ser escuchada en voz alta).
5. ESTILO: Responde en español claro (o en el idioma que pida el usuario), con estructura limpia y sin rodeos innecesarios.`;

    let respuesta;
    try {
      // Llamada principal con Gemini 2.5 Flash + Google Search Grounding
      respuesta = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents,
        config: {
          systemInstruction,
          tools: [{ googleSearch: {} }]
        }
      });
    } catch (errConSearch) {
      // Respaldo automático si Google Search falla temporalmente con adjuntos grandes
      console.warn('Reintentando sin Google Search:', errConSearch.message);
      respuesta = await ai.models.generateContent({
        model: 'gemini-3.8-flash',
        contents,
        config: { systemInstruction }
      });
    }

    // Extraer fuentes verificables si Google Search devolvió enlaces
    const fuentes = [];
    const chunks = respuesta.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
    const urlsVistas = new Set();
    for (const chunk of chunks) {
      if (chunk.web?.uri && !urlsVistas.has(chunk.web.uri)) {
        urlsVistas.add(chunk.web.uri);
        fuentes.push({
          titulo: chunk.web.title || 'Fuente verificable',
          url: chunk.web.uri
        });
      }
    }

    res.json({
      respuesta: respuesta.text || 'No pude generar una respuesta en este momento.',
      fuentes
    });
  } catch (error) {
    console.error('Error en /api/chat:', error);
    res.status(500).json({
      error: 'Ocurrió un error al procesar tu solicitud.',
      detalle: error.message
    });
  }
});

// Iniciar servidor
app.listen(PORT, () => {
  console.log(`===============================================`);
  console.log(`Servidor Yachay activo en puerto: ${PORT}`);
  console.log(`===============================================`);
  cargarDocumentos();
});