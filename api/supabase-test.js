export default async function handler(req, res) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;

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

    if (!response.ok) {
      return res.status(500).json({
        error: "Error de conexión",
        status: response.status
      });
    }

    return res.status(200).json({
      success: true,
      message: "Vercel conectado correctamente a Supabase"
    });

  } catch (error) {
    return res.status(500).json({
      error: error.message
    });
  }
}
