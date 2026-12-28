const base = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const key = process.env.SUPABASE_SECRET_KEY;

async function db(path, method = 'GET', body) {
  const r = await fetch(`${base}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation,resolution=merge-duplicates'
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

  const data = await r.json();

  if (!r.ok) {
    throw Error(data.message || JSON.stringify(data));
  }

  return data;
}

const send = (res, status, data) =>
  res.status(status).json(data);

export default async function handler(req, res) {
  try {
    if (!base || !key) {
      throw Error('Faltan variables de Supabase');
    }

    // CONSULTAR GRUPOS
    if (req.method === 'GET') {
      const [gs, ms] = await Promise.all([
        db(
          'meeple_groups?select=id,name,created_at&order=created_at.asc'
        ),
        db(
          'meeple_group_members?select=group_id,username'
        )
      ]);

      return send(res, 200, {
        items: gs.map(g => ({
          ...g,
          members: ms
            .filter(m => m.group_id === g.id)
            .map(m => m.username)
        }))
      });
    }

    const b = req.body || {};

    // CREAR GRUPO
    if (req.method === 'POST') {
      const name = String(b.name || '').trim();

      if (!name || name.length > 80) {
        return send(res, 400, {
          error: 'Nombre no válido'
        });
      }

      const [g] = await db(
        'meeple_groups',
        'POST',
        { name }
      );

      return send(res, 201, {
        ...g,
        members: []
      });
    }

    if (!/^[0-9a-f-]{36}$/i.test(String(b.id || ''))) {
      return send(res, 400, {
        error: 'Grupo no válido'
      });
    }

    // MODIFICAR GRUPO O MIEMBROS
    if (req.method === 'PATCH') {
      if (b.name !== undefined) {
        const name = String(b.name).trim();

        if (!name || name.length > 80) {
          return send(res, 400, {
            error: 'Nombre no válido'
          });
        }

        await db(
          `meeple_groups?id=eq.${b.id}`,
          'PATCH',
          { name }
        );

        return send(res, 200, { ok: true });
      }

      const username = String(
        b.username || b.remove || ''
      ).trim();

      if (!/^[\w.-]{1,60}$/.test(username)) {
        return send(res, 400, {
          error: 'Usuario BGG no válido'
        });
      }

      if (b.remove) {
        await db(
          `meeple_group_members?group_id=eq.${b.id}&username=eq.${encodeURIComponent(username)}`,
          'DELETE'
        );
      } else {
        await db(
          'meeple_group_members?on_conflict=group_id,username',
          'POST',
          {
            group_id: b.id,
            username
          }
        );
      }

      return send(res, 200, { ok: true });
    }

    // ELIMINAR GRUPO
    if (req.method === 'DELETE') {
      await db(
        `meeple_groups?id=eq.${b.id}`,
        'DELETE'
      );

      return send(res, 200, { ok: true });
    }

    return send(res, 405, {
      error: 'Método no permitido'
    });

  } catch (e) {
    return send(res, 500, {
      error: e.message
    });
  }
}
