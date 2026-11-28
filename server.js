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

function formatGeminiError(err, fallbackMessage) {
  const rawStatus = Number(err?.status ?? err?.code);
  const status = Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus <= 599 ? rawStatus : 500;
  const msg = String(err?.message || "");

  if (status === 429 || msg.includes("RESOURCE_EXHAUSTED") || msg.toLowerCase().includes("quota")) {
    const isFreeTierBlocked = msg.includes("limit: 0") || msg.includes("free_tier");
    return {
      status: 429,
      body: {
        code: isFreeTierBlocked ? "PAID_KEY_REQUIRED" : "RATE_LIMITED",
        retryable: !isFreeTierBlocked,
        error: isFreeTierBlocked
          ? "El probador virtual usa un modelo de generación de imágenes que requiere una clave API de pago. Selecciona una clave con facturación habilitada en Settings > Secrets."
          : "Se excedió temporalmente la cuota de la API de Gemini. Intenta de nuevo en unos momentos o selecciona una clave con facturación en Settings > Secrets.",
      },
    };
  }

  if (
    status === 403 ||
    msg.includes("PERMISSION_DENIED") ||
    msg.includes("API_KEY_INVALID") ||
    (status === 400 && msg.toLowerCase().includes("api key"))
  ) {
    return {
      status: status === 403 ? 403 : 400,
      body: {
        code: "INVALID_API_KEY",
        retryable: false,
        error: "La clave API de Gemini no es válida o no tiene permisos. Verifica tu clave en Settings > Secrets.",
      },
    };
  }

  return {
    status,
    body: {
      code: "API_ERROR",
      retryable: status >= 500,
      error: fallbackMessage,
    },
  };
}

app.post("/api/analyze", async (req, res) => {
  try {
    const ai = getAiClient();
    if (!ai) {
      return res.status(500).json({
        code: "MISSING_API_KEY",
        retryable: false,
        error: "GEMINI_API_KEY no está configurada en el servidor. Configúrala en Settings > Secrets.",
      });
    }

    const { imageBase64, mimeType, styleFilter } = req.body || {};
    if (!imageBase64 || typeof imageBase64 !== "string") {
      return res.status(400).json({ error: "Falta la imagen para analizar.", retryable: false });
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
      return res.status(502).json({ error: "Respuesta vacía del modelo.", retryable: true });
    }

    const parsed = JSON.parse(rawText);
    return res.json(parsed);
  } catch (err) {
    console.error("Error in /api/analyze:", err);
    const formatted = formatGeminiError(err, "Error al analizar el retrato.");
    return res.status(formatted.status).json(formatted.body);
  }
});

app.post("/api/tryon", async (req, res) => {
  try {
    const ai = getAiClient();
    if (!ai) {
      return res.status(500).json({
        code: "MISSING_API_KEY",
        retryable: false,
        error: "GEMINI_API_KEY no está configurada en el servidor. Configúrala en Settings > Secrets.",
      });
    }

    const { imageBase64, mimeType, prompt } = req.body || {};
    if (!imageBase64 || typeof imageBase64 !== "string" || !prompt || typeof prompt !== "string") {
      return res.status(400).json({ error: "Faltan datos requeridos para generar la simulación.", retryable: false });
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
      return res.status(502).json({ error: "No se recibió imagen simulada del modelo.", retryable: true });
    }

    return res.json({
      mimeType: imagePart.inlineData.mimeType || "image/png",
      data: imagePart.inlineData.data,
    });
  } catch (err) {
    console.error("Error in /api/tryon:", err);
    const formatted = formatGeminiError(err, "Error al generar la simulación.");
    return res.status(formatted.status).json(formatted.body);
  }
});

app.use(express.static(__dirname));

app.use((_req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`my hairstyles server running on http://0.0.0.0:${PORT}`);
});
