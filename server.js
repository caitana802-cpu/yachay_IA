import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import Groq from 'groq-sdk';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json());

const apiKey = process.env.GROQ_API_KEY || process.env.API_KEY;
const groq = new Groq({ apiKey });

const systemInstruction = 'Eres un asistente personal directo, claro y práctico. Ayudas a preparar exposiciones.';

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.post(['/chat', '/api/chat'], async (req, res) => {
  try {
    const { history = [] } = req.body;
    const userMessage = req.body.message || req.body.prompt || req.body.text;

    if (!userMessage || typeof userMessage !== 'string') {
      return res.status(400).json({ error: 'No se recibió ningún mensaje de texto.' });
    }

    const formattedHistory = Array.isArray(history)
      ? history
          .map(h => {
            const text = h.parts && h.parts[0] ? h.parts[0].text : (h.content || h.text);
            return {
              role: h.role === 'model' ? 'assistant' : (h.role || 'user'),
              content: typeof text === 'string' ? text : ''
            };
          })
          .filter(h => h.content.trim() !== '')
      : [];

    const messages = [
      { role: 'system', content: systemInstruction },
      ...formattedHistory,
      { role: 'user', content: userMessage }
    ];

    const response = await groq.chat.completions.create({
      model: 'llama-3.3-70b-versatile',
      messages,
      temperature: 0.7,
    });

    res.json({ reply: response.choices[0].message.content });
  } catch (error) {
    console.error('Error en chat:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Servidor corriendo en el puerto ${PORT}`);
});