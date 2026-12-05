import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenerativeAI } from '@google/generative-ai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(cors());
app.use(express.json({ limit: '25mb' }));

// Toma tu clave API configurada en Render
const apiKey = process.env.GEMINI_API_KEY || process.env.API_KEY;
const genAI = new GoogleGenerativeAI(apiKey);

// Carga automáticamente todos los archivos PDF que estén en la carpeta del proyecto o en una carpeta /pdfs
function cargarPDFs() {
  const pdfParts = [];
  const carpetas = [__dirname, path.join(__dirname, 'pdfs')];

  for (const carpeta of carpetas) {
    if (!fs.existsSync(carpeta)) continue;
    const archivos = fs.readdirSync(carpeta);
    for (const archivo of archivos) {
      if (archivo.toLowerCase().endsWith('.pdf')) {
        const ruta = path.join(carpeta, archivo);
        const data = fs.readFileSync(ruta).toString('base64');
        pdfParts.push({
          inlineData: {
            mimeType: 'application/pdf',
            data
          }
        });
        console.log(`PDF cargado: ${archivo}`);
      }
    }
  }
  return pdfParts;
}

const pdfsBase = cargarPDFs();

const model = genAI.getGenerativeModel({
  model: 'gemini-3.8-flash',
  tools: [{ googleSearch: {} }],
  systemInstruction: `Eres un asistente de IA inteligente, natural y directo, con un estilo de conversación fluido como ChatGPT.
Reglas principales:
1. Puedes conversar sobre cualquier tema general, usando la búsqueda en tiempo real y fuentes verificables cuando necesites datos actuales o generales.
2. Para todo lo relacionado con Quechua y Aymara (vocabulario, gramática, traducciones y expresiones), debes basarte ESTRICTAMENTE en los documentos PDF proporcionados. Nunca inventes palabras ni mezcles variantes que no estén en esos documentos.
3. Si el usuario te pide hablar todo en Quechua, todo en Aymara o en español, adáptate de inmediato a su pedido.
4. Si el usuario envía una foto de la cámara o sube una imagen, identifica el objeto o contenido con claridad y tradúcelo al Quechua y al Aymara según los PDFs (o responde lo que el usuario pida sobre la imagen).
5. Razona con claridad, responde rápido y sin rodeos innecesarios.`
});

// Muestra tu página web
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// Endpoint principal de chat (texto + imágenes + historial)
app.post('/chat', async (req, res) => {
  try {
    const { message, imageBase64, mimeType, history = [] } = req.body;

    if (!message && !imageBase64) {
      return res.status(400).json({ reply: 'Envía un mensaje o una imagen.' });
    }

    const contents = [];

    // Si hay PDFs cargados, se envían como base de conocimiento al inicio del contexto
    if (pdfsBase.length > 0) {
      contents.push({
        role: 'user',
        parts: [
          ...pdfsBase,
          { text: 'Usa estos documentos PDF como tu base estricta de referencia para Quechua y Aymara en toda nuestra conversación.' }
        ]
      });
      contents.push({
        role: 'model',
        parts: [{ text: 'Entendido. Usaré estrictamente estos documentos para Quechua y Aymara.' }]
      });
    }

    // Agrega el historial reciente de la conversación
    for (const item of history.slice(-10)) {
      contents.push({
        role: item.role,
        parts: [{ text: item.text }]
      });
    }

    // Mensaje actual del usuario (con o sin imagen)
    const currentParts = [];
    if (imageBase64) {
      currentParts.push({
        inlineData: {
          mimeType: mimeType || 'image/jpeg',
          data: imageBase64
        }
      });
    }
    currentParts.push({
      text: message || 'Identifica qué objeto aparece en esta imagen y tradúcelo al Quechua y al Aymara según los documentos.'
    });

    contents.push({
      role: 'user',
      parts: currentParts
    });

    const result = await model.generateContent({ contents });
    const response = await result.response;
    res.json({ reply: response.text() });
  } catch (error) {
    console.error('Error en el servidor:', error);
    res.status(500).json({ reply: 'Hubo un problema al conectar con la IA. Revisa tu clave API o el tamaño de los archivos en Render.' });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Servidor funcionando en el puerto ${PORT}`);
});