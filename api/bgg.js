import { XMLParser } from 'fast-xml-parser';

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  isArray: n =>
    ['item', 'link', 'poll', 'results', 'result'].includes(n)
});

const arr = x => Array.isArray(x) ? x : x ? [x] : [];

const num = x =>
  x == null || x === '' || x === 'N/A'
    ? null
    : Number.isFinite(Number(x))
      ? Number(x)
      : null;

const val = (x, k) => x?.[k]?.['@_value'];

const text = x =>
  typeof x === 'object' ? x?.['#text'] ?? '' : x ?? '';

// =====================================================
// CONFIGURACIÓN DE SUPABASE
// =====================================================

const SUPABASE_URL = process.env.SUPABASE_URL
  ?.trim()
  .replace(/\/+$/, '');

const SUPABASE_KEY =
  process.env.SUPABASE_SECRET_KEY?.trim();

async function db(path, options = {}) {

  if (!SUPABASE_URL || !SUPABASE_KEY) {
    throw new Error('Supabase no configurado');
  }

  const response = await fetch(
    `${SUPABASE_URL}/rest/v1/${path}`,
    {
      ...options,
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
        ...options.headers
      }
    }
  );

  const body = await response.text();

  let data = null;

  if (body) {
    try {
      data = JSON.parse(body);
    } catch {
      data = null;
    }
  }

  // Mostrar el error real de Supabase
  if (!response.ok) {

    const table = path.split('?')[0];

    console.error('Error Supabase:', {
      table,
      status: response.status,
      code: data?.code,
      message: data?.message,
      details: data?.details,
      hint: data?.hint
    });

    throw new Error(
      `Supabase | Tabla: ${table} | ` +
      `Estado: ${response.status} | ` +
      `Código: ${data?.code || 'SIN_CODIGO'} | ` +
      `${data?.message || 'Sin detalle'}`
    );
  }

  return data;
}

// =====================================================
// UPSERT SEGURO SIN DUPLICADOS
// =====================================================

async function upsert(table, rows, conflict) {

  if (!rows.length) return [];

  const conflictFields = conflict.split(',');

  // Evitar registros duplicados según la clave única
  const uniqueRows = new Map();

  for (const row of rows) {

    const key = conflictFields
      .map(field => row[field])
      .join('::');

    if (uniqueRows.has(key)) {
      uniqueRows.set(key, {
        ...uniqueRows.get(key),
        ...row
      });
    } else {
      uniqueRows.set(key, row);
    }
  }

  const cleanRows = [...uniqueRows.values()];

  console.log(
    `Supabase ${table}: ` +
    `${rows.length} registros originales, ` +
    `${cleanRows.length} únicos, ` +
    `${rows.length - cleanRows.length} duplicados`
  );

  // Guardar en bloques de 100
  for (let i = 0; i < cleanRows.length; i += 100) {

    await db(
      `${table}?on_conflict=${conflict}`,
      {
        method: 'POST',

        headers: {
          Prefer:
            'resolution=merge-duplicates,return=minimal'
        },

        body: JSON.stringify(
          cleanRows.slice(i, i + 100)
        )
      }
    );
  }
}

async function update(table, filters, values) {

  return db(`${table}?${filters}`, {
    method: 'PATCH',
    body: JSON.stringify(values)
  });
}

// =====================================================
// PROCESAR JUEGOS DE BGG
// =====================================================

export function game(i) {

  const st = i.statistics?.ratings;

  const poll = arr(i.poll).find(
    p => p['@_name'] === 'suggested_numplayers'
  );

  return {

    id: Number(i['@_id']),

    type: i['@_type'],

    links: arr(i.link)
      .filter(l =>
        [
          'boardgamereimplementation',
          'boardgameexpansion',
          'boardgameversion'
        ].includes(l['@_type'])
      )
      .map(l => ({
        type: l['@_type'],
        id: Number(l['@_id']),
        name: l['@_value'],
        inbound: l['@_inbound'] === 'true'
      })),

    name:
      arr(i.name).find(
        n => n['@_type'] === 'primary'
      )?.['@_value'] ?? '',

    year: num(val(i, 'yearpublished')),

    min: num(val(i, 'minplayers')),

    max: num(val(i, 'maxplayers')),

    time: num(val(i, 'playingtime')),

    minTime: num(val(i, 'minplaytime')),

    maxTime: num(val(i, 'maxplaytime')),

    weight: num(val(st, 'averageweight')),

    rating: num(val(st, 'average')),

    image: i.thumbnail || i.image || null,

    mechanics: arr(i.link)
      .filter(l =>
        l['@_type'] === 'boardgamemechanic'
      )
      .map(l => l['@_value']),

    categories: arr(i.link)
      .filter(l =>
        l['@_type'] === 'boardgamecategory'
      )
      .map(l => l['@_value']),

    poll: arr(poll?.results).map(r => ({

      players: r['@_numplayers'],

      votes: arr(r.result).map(v => ({
        label: v['@_value'],
        votes: num(v['@_numvotes']) || 0
      }))
    }))
  };
}

// =====================================================
// PROCESAR COLECCIÓN DE BGG
// =====================================================

export function collection(i) {

  return {

    id: Number(i['@_objectid']),

    name: String(text(i.name)),

    owned: i.status?.['@_own'] === '1',

    expansion:
      i['@_subtype'] === 'boardgameexpansion',

    userRating:
      num(i.stats?.rating?.['@_value']) > 0
        ? num(i.stats?.rating?.['@_value'])
        : null
  };
}

// =====================================================
// LEER COLECCIÓN DESDE SUPABASE
// =====================================================

async function getCachedCollection(username, mode) {

  const users = await db(
    `bgg_users?username=eq.${encodeURIComponent(username)}` +
    '&select=username,last_sync,sync_status'
  );

  if (!users?.length) return null;

  const user = users[0];

  // Buscar una importación completa
  const history = await db(
    `sync_history?username=eq.${encodeURIComponent(username)}` +
    `&status=eq.${mode}_completed` +
    '&select=id,finished_at' +
    '&order=finished_at.desc&limit=1'
  );

  if (!history?.length) return null;

  const filters =
    mode === 'collection'
      ? '&owned=eq.true'
      : '&personal_rating=not.is.null';

  const rows = await db(
    `collections?username=eq.${encodeURIComponent(username)}` +
    filters +
    '&select=game_id,owned,personal_rating,games(name,game_type)' +
    '&limit=10000'
  );

  if (!Array.isArray(rows)) return null;

  return {

    items: rows.map(r => ({

      id: r.game_id,

      name: r.games?.name || '',

      owned: r.owned,

      expansion:
        r.games?.game_type === 'boardgameexpansion',

      userRating: r.personal_rating
    })),

    lastSync:
      history[0].finished_at || user.last_sync
  };
}

// =====================================================
// GUARDAR COLECCIÓN EN SUPABASE
// =====================================================

async function saveCollection(username, items, mode) {

  // -------------------------------------------------
  // ELIMINAR DUPLICADOS DE BGG
  // -------------------------------------------------

  const uniqueGames = new Map();

  for (const g of items) {

    const previous = uniqueGames.get(g.id);

    if (previous) {

      uniqueGames.set(g.id, {

        ...previous,

        // Si alguna entrada está marcada
        // como propia, conservamos ese estado
        owned:
          previous.owned || g.owned,

        // Conservar la última valoración
        // disponible no vacía
        userRating:
          g.userRating ?? previous.userRating
      });

    } else {

      uniqueGames.set(g.id, g);
    }
  }

  console.log(
    `${username}: ` +
    `${items.length} entradas originales, ` +
    `${uniqueGames.size} juegos únicos, ` +
    `${items.length - uniqueGames.size} duplicados`
  );

  items = [...uniqueGames.values()];

  const now = new Date().toISOString();

  const encoded = encodeURIComponent(username);

  // -------------------------------------------------
  // CREAR USUARIO SI NO EXISTE
  // -------------------------------------------------

  await upsert(
    'bgg_users',
    [{ username }],
    'username'
  );

  await update(
    'bgg_users',
    `username=eq.${encoded}`,
    {
      sync_status: 'syncing',
      updated_at: now
    }
  );

  // -------------------------------------------------
  // INICIAR HISTORIAL DE SINCRONIZACIÓN
  // -------------------------------------------------

  const syncRows = await db('sync_history', {

    method: 'POST',

    body: JSON.stringify({

      username,

      started_at: now,

      status: 'running'
    })
  });

  const syncId = syncRows?.[0]?.id;

  try {

    // -----------------------------------------------
    // RECUPERAR DATOS EXISTENTES
    // -----------------------------------------------

    const existing = await db(

      `collections?username=eq.${encoded}` +

      '&select=game_id,owned,personal_rating' +

      '&limit=10000'
    );

    const existingMap = new Map(

      (existing || []).map(r => [
        r.game_id,
        r
      ])
    );

    // -----------------------------------------------
    // GUARDAR JUEGOS
    // -----------------------------------------------

    // Primero guardamos los juegos mínimos.
    // collections.game_id referencia games.bgg_id.

    await upsert(

      'games',

      items.map(g => ({

        bgg_id: g.id,

        name: g.name || `BGG ${g.id}`,

        game_type:
          g.expansion
            ? 'boardgameexpansion'
            : 'boardgame'
      })),

      'bgg_id'
    );

    const incomingIds = new Set(

      items.map(g => g.id)
    );

    // -----------------------------------------------
    // PREPARAR COLECCIÓN Y VALORACIONES
    // -----------------------------------------------

    const rows = items.map(g => {

      const previous =
        existingMap.get(g.id);

      return {

        username,

        game_id: g.id,

        owned:
          mode === 'collection'
            ? g.owned
            : previous?.owned ?? false,

        personal_rating:
          g.userRating ??
          previous?.personal_rating ??
          null,

        last_sync: now
      };
    });

    await upsert(

      'collections',

      rows,

      'username,game_id'
    );

    // -----------------------------------------------
    // DETECTAR JUEGOS ELIMINADOS DE LA COLECCIÓN
    // -----------------------------------------------

    if (mode === 'collection') {

      const removed = (existing || [])

        .filter(r =>

          r.owned &&

          !incomingIds.has(r.game_id)
        )

        .map(r => ({

          username,

          game_id: r.game_id,

          owned: false,

          personal_rating: r.personal_rating,

          last_sync: now
        }));

      await upsert(

        'collections',

        removed,

        'username,game_id'
      );
    }

    // -----------------------------------------------
    // FINALIZAR SINCRONIZACIÓN
    // -----------------------------------------------

    await update(

      'bgg_users',

      `username=eq.${encoded}`,

      {

        last_sync: now,

        sync_status: 'ready',

        games_count:
          mode === 'collection'

            ? items.filter(g => g.owned).length

            : (existing || [])
                .filter(r => r.owned).length,

        updated_at: now
      }
    );

    if (syncId) {

      await update(

        'sync_history',

        `id=eq.${syncId}`,

        {

          status: `${mode}_completed`,

          finished_at: now,

          games_processed: items.length
        }
      );
    }

    console.log(

      `${username}: ${mode} guardado correctamente`
    );

    return now;

  } catch (error) {

    console.error(

      `Error guardando ${mode} de ${username}:`,

      error.message
    );

    // Marcar la sincronización como fallida,
    // sin ocultar el error original.

    try {

      await update(

        'bgg_users',

        `username=eq.${encoded}`,

        {

          sync_status: 'error',

          updated_at: new Date().toISOString()
        }
      );

      if (syncId) {

        await update(

          'sync_history',

          `id=eq.${syncId}`,

          {

            status: 'error',

            finished_at: new Date().toISOString(),

            error_message: error.message
          }
        );
      }

    } catch (secondaryError) {

      console.error(

        'Error actualizando estado de sincronización:',

        secondaryError.message
      );
    }

    // Conservar el error original
    throw error;
  }
}

// =====================================================
// CONSULTAR BOARDGAMEGEEK
// =====================================================

async function fetchBGG(endpoint) {

  const token = process.env.BGG_TOKEN;

  if (!token) {

    throw new Error('Falta configurar BGG_TOKEN');
  }

  const response = await fetch(

    'https://boardgamegeek.com/xmlapi2/' + endpoint,

    {

      headers: {

        Authorization: 'Bearer ' + token
      },

      signal: AbortSignal.timeout(20000)
    }
  );

  if (response.status === 202) {

    return { pending: true };
  }

  if (!response.ok) {

    throw new Error(

      'BGG respondió con estado ' +
      response.status
    );
  }

  const xml = await response.text();

  if (xml.length > 12000000) {

    throw new Error('Respuesta demasiado grande');
  }

  const data = parser.parse(xml);

  return {

    items: arr(data.items?.item)
  };
}

// =====================================================
// HANDLER PRINCIPAL
// =====================================================

export default async function handler(req, res) {

  res.setHeader(

    'Cache-Control',

    'private, no-store'
  );

  if (req.method !== 'GET') {

    return res.status(405).json({

      error: 'Método no permitido'
    });
  }

  const { mode, q, refresh } = req.query;

  try {

    // -------------------------------------------------
    // 1. BÚSQUEDA GENERAL
    // -------------------------------------------------

    if (

      mode === 'search' &&

      typeof q === 'string' &&

      q.trim().length >= 2 &&

      q.length <= 100
    ) {

      const result = await fetchBGG(

        'search?type=boardgame&query=' +

        encodeURIComponent(q.trim())
      );

      if (result.pending) {

        res.setHeader('Retry-After', '5');

        return res.status(202).json({

          pending: true
        });
      }

      return res.json({

        items: result.items.map(i => ({

          id: Number(i['@_id']),

          name:

            arr(i.name).find(

              n => n['@_type'] === 'primary'

            )?.['@_value'] ?? '',

          year: num(val(i, 'yearpublished'))
        }))
      });
    }

    // -------------------------------------------------
    // 2. DETALLES DE JUEGOS
    // -------------------------------------------------

    if (

      mode === 'thing' &&

      typeof q === 'string' &&

      /^\d+(,\d+){0,19}$/.test(q)
    ) {

      const result = await fetchBGG(

        'thing?stats=1&id=' + q
      );

      if (result.pending) {

        res.setHeader('Retry-After', '5');

        return res.status(202).json({

          pending: true
        });
      }

      return res.json({

        items: result.items.map(game)
      });
    }

    // -------------------------------------------------
    // 3. COLECCIONES Y VALORACIONES
    // -------------------------------------------------

    const collectionModes = [

      'collection',

      'ratings',

      'refresh'
    ];

    if (

      collectionModes.includes(mode) &&

      typeof q === 'string' &&

      /^[\w.-]{1,60}$/.test(q)
    ) {

      // Evitar duplicados de usuario por mayúsculas
      const username = q.toLowerCase();

      const actualMode =

        mode === 'refresh'

          ? 'collection'

          : mode;

      const forceRefresh =

        mode === 'refresh' ||

        refresh === '1' ||

        refresh === 'true';

      // -----------------------------------------------
      // 3A. BUSCAR PRIMERO EN SUPABASE
      // -----------------------------------------------

      if (!forceRefresh) {

        const cached = await getCachedCollection(

          username,

          actualMode
        );

        if (cached) {

          return res.json({

            items: cached.items,

            source: 'supabase',

            cached: true,

            lastSync: cached.lastSync,

            username
          });
        }
      }

      // -----------------------------------------------
      // 3B. SI NO EXISTE, CONSULTAR BGG
      // -----------------------------------------------

      const endpoint =

        'collection?' +

        (actualMode === 'collection'

          ? 'own=1'

          : 'rated=1') +

        '&stats=1' +

        '&excludesubtype=boardgameexpansion' +

        '&username=' +

        encodeURIComponent(username);

      const result = await fetchBGG(endpoint);

      // BGG puede tardar en preparar la colección.
      // No guardar información incompleta.

      if (result.pending) {

        res.setHeader('Retry-After', '5');

        return res.status(202).json({

          pending: true,

          source: 'bgg',

          username
        });
      }

      const items = result.items

        .map(collection)

        .filter(g =>

          Number.isInteger(g.id) &&

          g.id > 0
        );

      // -----------------------------------------------
      // 3C. GUARDAR EN SUPABASE
      // -----------------------------------------------

      const lastSync = await saveCollection(

        username,

        items,

        actualMode
      );

      return res.json({

        items,

        source: 'bgg',

        cached: false,

        lastSync,

        username,

        saved: true
      });
    }

    return res.status(400).json({

      error: 'Consulta no válida'
    });

  } catch (error) {

    console.error(

      'Meeple Match:',

      error.message
    );

    return res.status(502).json({

      error:

        error.message ||

        'No se pudo completar la consulta.'
    });
  }
}
