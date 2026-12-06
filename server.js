const express = require('express');
const path = require('path');
const Groq = require('groq-sdk');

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
    const { history = [], message } = req.body;

    const formattedHistory = history.map(h => ({
      role: h.role === 'model' ? 'assistant' : h.role,
      content: h.parts ? h.parts[0].text : h.content
    }));

    const messages = [
      { role: 'system', content: systemInstruction },
      ...formattedHistory,
      { role: 'user', content: message }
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