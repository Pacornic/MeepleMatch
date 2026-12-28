const base = (process.env.SUPABASE_URL || '')
  .replace(/\/$/, '');

const key = process.env.SUPABASE_SECRET_KEY;
const token = process.env.BGG_TOKEN;

async function db(path, method = 'GET', body) {
  const r = await fetch(
    `${base}/rest/v1/${path}`,
    {
      method,
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation'
      },
      body: body === undefined
        ? undefined
        : JSON.stringify(body)
    }
  );

  const data = await r.json();

  if (!r.ok) {
    throw Error(
      data.message || JSON.stringify(data)
    );
  }

  return data;
}

// LEER ATRIBUTOS DEL XML
function attrs(s) {
  const o = {};

  for (const m of s.matchAll(
    /([\w-]+)\s*=\s*["']([^"']*)["']/g
  )) {
    o[m[1]] = m[2];
  }

  return o;
}

// PROCESAR ENCUESTA BGG
function parse(xml) {
  const result = {};

  for (const item of xml.matchAll(
    /<item\b([^>]*)>([\s\S]*?)<\/item>/g
  )) {
    const id = attrs(item[1]).id;

    if (!id) continue;

    const poll = [
      ...item[2].matchAll(
        /<poll\b([^>]*)>([\s\S]*?)<\/poll>/g
      )
    ].find(
      p =>
        attrs(p[1]).name ===
        'suggested_numplayers'
    );

    if (!poll) {
      result[id] = [];
      continue;
    }

    const rows = [];

    for (const block of poll[2].matchAll(
      /<results\b([^>]*)>([\s\S]*?)<\/results>/g
    )) {
      const players =
        attrs(block[1]).numplayers;

      let best = 0;
      let total = 0;

      for (const vote of block[2].matchAll(
        /<result\b([^>]*?)\/?>/g
      )) {
        const a = attrs(vote[1]);
        const n = Number(a.numvotes) || 0;

        if (
          [
            'Best',
            'Recommended',
            'Not Recommended'
          ].includes(a.value)
        ) {
          total += n;

          if (a.value === 'Best') {
            best = n;
          }
        }
      }

      if (players) {
        rows.push({
          players,
          best,
          total
        });
      }
    }

    result[id] = rows;
  }

  return result;
}

export default async function handler(req, res) {
  try {
    if (req.method !== 'POST') {
      return res.status(405).json({
        error: 'Método no permitido'
      });
    }

    if (!base || !key || !token) {
      throw Error(
        'Faltan variables de entorno'
      );
    }

    const ids = [
      ...new Set(
        (req.body?.ids || []).map(String)
      )
    ];

    if (
      !ids.length ||
      ids.length > 20 ||
      ids.some(x => !/^\d+$/.test(x))
    ) {
      return res.status(400).json({
        error:
          'Se admiten de 1 a 20 IDs numéricos'
      });
    }

    // CONSULTAR CACHÉ SUPABASE
    const rows = await db(
      `games?select=bgg_id,player_poll,poll_updated_at&bgg_id=in.(${ids.join(',')})`
    );

    const fresh =
      Date.now() - 30 * 86400000;

    const items = {};
    const missing = [];

    for (const id of ids) {
      const row = rows.find(
        x => String(x.bgg_id) === id
      );

      if (
        row?.poll_updated_at &&
        new Date(
          row.poll_updated_at
        ).getTime() > fresh
      ) {
        items[id] = row.player_poll ?? [];
      } else {
        missing.push(id);
      }
    }

    // CONSULTAR BGG SOLO SI FALTA
    if (missing.length) {
      const r = await fetch(
        'https://boardgamegeek.com/xmlapi2/thing?id=' +
          missing.join(','),
        {
          headers: {
            Authorization: 'Bearer ' + token,
            Accept: 'application/xml'
          }
        }
      );

      if (!r.ok) {
        return res
          .status(r.status === 202 ? 503 : 502)
          .json({
            error:
              'BGG no respondió: ' +
              r.status +
              '. Inténtalo de nuevo.'
          });
      }

      const xml = await r.text();

      if (!xml.includes('<items')) {
        throw Error(
          'Respuesta XML inesperada de BGG'
        );
      }

      const parsed = parse(xml);

      for (const id of missing) {
        if (
          !Object.hasOwn(parsed, id)
        ) {
          continue;
        }

        items[id] = parsed[id];

        const exists = rows.some(
          x => String(x.bgg_id) === id
        );

        // GUARDAR EN SUPABASE
        if (exists) {
          await db(
            `games?bgg_id=eq.${id}`,
            'PATCH',
            {
              player_poll: parsed[id],
              poll_updated_at:
                new Date().toISOString()
            }
          );
        }
      }
    }

    return res.status(200).json({
      items
    });

  } catch (e) {
    return res.status(500).json({
      error: e.message
    });
  }
}
