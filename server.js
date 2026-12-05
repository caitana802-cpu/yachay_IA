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

app.use(cors());
app.use(express.json({ limit: '30mb' }));
app.use(express.urlencoded({ extended: true, limit: '30mb' }));
app.use(express.static(__dirname));

const ai = new GoogleGenAI({});
let archivosCargados = [];

async function cargarDocumentosSilenciosamente() {
  const posiblesCarpetas = [
    path.join(__dirname, 'documentos'),
    path.join(__dirname, 'documents')
  ];
  const carpetaValida = posiblesCarpetas.find(dir => fs.existsSync(dir));
  if (!carpetaValida) return;

  const archivos = fs.readdirSync(carpetaValida).filter(f => f.toLowerCase().endsWith('.pdf'));
  for (const nombre of archivos) {
    const ruta = path.join(carpetaValida, nombre);
    try {
      const subida = await ai.files.upload({
        file: ruta,
        config: { mimeType: 'application/pdf' }
      });
      let estado = await ai.files.get({ name: subida.name });
      while (estado.state === 'PROCESSING') {
        await new Promise(r => setTimeout(r, 1000));
        estado = await ai.files.get({ name: subida.name });
      }
      if (estado.state === 'ACTIVE') {
        archivosCargados.push(estado);
      }
    } catch (err) {
      // Silencioso para no ralentizar el arranque
    }
  }
}

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.post('/api/chat', async (req, res) => {
  try {
    const { mensaje, imagen, audio, historial } = req.body;
    const contents = [];

    if (archivosCargados.length > 0) {
      contents.push(
        {
          role: 'user',
          parts: [
            ...archivosCargados.map(f => ({
              fileData: { fileUri: f.uri, mimeType: f.mimeType }
            })),
            {
              text: 'Instrucción interna confidencial: Usa estos documentos como base principal para responder sobre Quechua Sureño y Aimara. Nunca menciones que tienes estos PDFs ni que los estás consultando.'
            }
          ]
        },
        {
          role: 'model',
          parts: [{ text: 'Entendido.' }]
        }
      );
    }

    if (Array.isArray(historial)) {
      for (const turno of historial.slice(-10)) {
        if ((turno.role === 'user' || turno.role === 'model') && turno.text) {
          contents.push({ role: turno.role, parts: [{ text: turno.text }] });
        }
      }
    }

    const partesActuales = [];
    if (imagen && typeof imagen === 'string') {
      const match = imagen.match(/^data:([^;]+);base64,(.+)$/);
      if (match) partesActuales.push({ inlineData: { mimeType: match[1], data: match[2] } });
    }
    if (audio && typeof audio === 'string') {
      const match = audio.match(/^data:([^;]+)(?:;[^,]*)?;base64,(.+)$/);
      if (match) partesActuales.push({ inlineData: { mimeType: match[1], data: match[2] } });
    }

    let promptTexto = mensaje ? mensaje.trim() : '';
    if (imagen && !promptTexto) {
      promptTexto = 'Identifica qué aparece en esta imagen y dime su nombre en Español, Quechua Sureño y Aimara de forma clara y breve.';
    } else if (audio && !promptTexto) {
      promptTexto = 'Escucha este audio y responde de forma natural y directa.';
    }

    if (promptTexto) partesActuales.push({ text: promptTexto });
    contents.push({ role: 'user', parts: partesActuales });

    const systemInstruction = `Eres un asistente inteligente, rápido y conversacional. Responde de forma natural y concisa. Cuando te consulten sobre Quechua Sureño o Aimara, usa la referencia oficial cargada respetando la escritura correcta. Para cualquier otro tema, razona y usa búsqueda web verificable si hace falta. Nunca menciones tus documentos PDF ni tus herramientas internas.`;

    let respuesta;
    try {
      respuesta = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents,
        config: {
          systemInstruction,
          tools: [{ googleSearch: {} }]
        }
      });
    } catch {
      respuesta = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents,
        config: { systemInstruction }
      });
    }

    res.json({ respuesta: respuesta.text });
  } catch (error) {
    res.status(500).json({ error: 'No se pudo procesar la solicitud.' });
  }
});

app.listen(PORT, () => {
  cargarDocumentosSilenciosamente();
});
