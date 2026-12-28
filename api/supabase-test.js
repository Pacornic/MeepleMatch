export default async function handler(req, res) {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/+$/, "");
  const key = process.env.SUPABASE_SECRET_KEY?.trim();

  if (!url || !key) {
    return res.status(500).json({
      error: "Faltan las variables de Supabase"
    });
  }

  try {
    const response = await fetch(
      `${url}/rest/v1/bgg_users?select=username&limit=1`,
      {
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`
        }
      }
    );

    const data = await response.json();

    if (!response.ok) {
      return res.status(response.status).json({
        error: "Error de conexión",
        status: response.status,
        code: data.code,
        message: data.message,
        hint: data.hint
      });
    }

    return res.status(200).json({
      success: true,
      message: "Vercel conectado correctamente a Supabase",
      data: data
    });

  } catch (error) {
    return res.status(500).json({
      error: error.message
    });
  }
}
