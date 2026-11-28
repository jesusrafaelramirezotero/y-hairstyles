import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI, Type } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: "25mb" }));

function getAiClient() {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

app.post("/api/analyze", async (req, res) => {
  try {
    const ai = getAiClient();
    if (!ai) {
      return res.status(500).json({ error: "GEMINI_API_KEY no está configurada en el servidor." });
    }

    const { imageBase64, mimeType, styleFilter } = req.body || {};
    if (!imageBase64 || typeof imageBase64 !== "string") {
      return res.status(400).json({ error: "Falta la imagen para analizar." });
    }

    const validMime = typeof mimeType === "string" && mimeType.startsWith("image/") ? mimeType : "image/jpeg";
    const filter = ["masculino", "femenino", "unisex"].includes(styleFilter) ? styleFilter : "masculino";

    const prompt = `Analiza el rostro y el cabello de la persona en esta foto para la categoría de estilo "${filter}".
Responde EXCLUSIVAMENTE en español y en JSON válido con los campos solicitados.
Asigna puntajes realistas entre 60 y 98 y recomienda exactamente 5 cortes ideales para su tipo de rostro y textura.
En el campo "icon" de cada recomendación usa solo uno de estos valores exactos: "crop", "sidepart", "quiff", "mullet", "buzz", "bob", "longlayers".`;

    const response = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: {
        parts: [
          { text: prompt },
          { inlineData: { mimeType: validMime, data: imageBase64 } },
        ],
      },
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            faceShape: { type: Type.STRING },
            densityScore: { type: Type.INTEGER },
            densityLabel: { type: Type.STRING },
            textureScore: { type: Type.INTEGER },
            textureLabel: { type: Type.STRING },
            currentScore: { type: Type.INTEGER },
            currentLabel: { type: Type.STRING },
            hairlineScore: { type: Type.INTEGER },
            hairlineLabel: { type: Type.STRING },
            overallScore: { type: Type.INTEGER },
            overallLabel: { type: Type.STRING },
            recommendations: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  match: { type: Type.INTEGER },
                  maintenance: { type: Type.STRING },
                  icon: { type: Type.STRING },
                  reason: { type: Type.STRING },
                  barberGuide: { type: Type.STRING },
                },
                required: ["name", "match", "maintenance", "icon", "reason", "barberGuide"],
              },
            },
          },
          required: [
            "faceShape",
            "densityScore",
            "densityLabel",
            "textureScore",
            "textureLabel",
            "currentScore",
            "currentLabel",
            "hairlineScore",
            "hairlineLabel",
            "overallScore",
            "overallLabel",
            "recommendations",
          ],
        },
      },
    });

    const rawText = (response.text || "").trim();
    if (!rawText) {
      return res.status(502).json({ error: "Respuesta vacía del modelo." });
    }

    const parsed = JSON.parse(rawText);
    return res.json(parsed);
  } catch (err) {
    console.error("Error in /api/analyze:", err);
    const status = Number(err?.status) || 500;
    return res.status(status).json({ error: err?.message || "Error al analizar el retrato." });
  }
});

app.post("/api/tryon", async (req, res) => {
  try {
    const ai = getAiClient();
    if (!ai) {
      return res.status(500).json({ error: "GEMINI_API_KEY no está configurada en el servidor." });
    }

    const { imageBase64, mimeType, prompt } = req.body || {};
    if (!imageBase64 || typeof imageBase64 !== "string" || !prompt || typeof prompt !== "string") {
      return res.status(400).json({ error: "Faltan datos requeridos para generar la simulación." });
    }

    const validMime = typeof mimeType === "string" && mimeType.startsWith("image/") ? mimeType : "image/jpeg";

    const response = await ai.models.generateContent({
      model: "gemini-3.1-flash-lite-image",
      contents: {
        parts: [
          { inlineData: { mimeType: validMime, data: imageBase64 } },
          { text: prompt },
        ],
      },
    });

    const parts = response.candidates?.[0]?.content?.parts ?? [];
    const imagePart = parts.find((p) => p.inlineData?.data);
    if (!imagePart?.inlineData?.data) {
      return res.status(502).json({ error: "No se recibió imagen simulada del modelo." });
    }

    return res.json({
      mimeType: imagePart.inlineData.mimeType || "image/png",
      data: imagePart.inlineData.data,
    });
  } catch (err) {
    console.error("Error in /api/tryon:", err);
    const status = Number(err?.status) || 500;
    return res.status(status).json({ error: err?.message || "Error al generar la simulación." });
  }
});

app.use(express.static(__dirname));

app.use((_req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`my hairstyles server running on http://0.0.0.0:${PORT}`);
});
