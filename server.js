const express = require('express');
const session = require('express-session');
const sqlite3 = require('sqlite3').verbose();
const axios = require('axios');
const path = require('path');
const config = require('../config.json');

const app = express();
const PORT = config.PORT_SITE;

// Initialisation de la base de données
const db = new sqlite3.Database(config.DB_NAME, (err) => {
  if (err) console.error('Erreur DB:', err);
  else console.log('Base de données connectée');
});

// Création des tables
db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS clients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nom TEXT NOT NULL,
    prenom TEXT NOT NULL,
    email TEXT,
    telephone TEXT,
    adresse TEXT,
    date_creation DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS utilisateurs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    discord_id TEXT UNIQUE NOT NULL,
    username TEXT NOT NULL,
    grade TEXT NOT NULL,
    avatar TEXT,
    date_creation DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS affaires (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    titre TEXT NOT NULL,
    type_affaire TEXT NOT NULL,
    client_id INTEGER,
    avocat_id INTEGER,
    victimes TEXT,
    chefs_inculpation TEXT,
    description TEXT,
    statut TEXT DEFAULT 'En cours',
    date_creation DATETIME DEFAULT CURRENT_TIMESTAMP,
    date_modification DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (client_id) REFERENCES clients(id),
    FOREIGN KEY (avocat_id) REFERENCES utilisateurs(id)
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS preuves (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    affaire_id INTEGER NOT NULL,
    type TEXT NOT NULL,
    titre TEXT NOT NULL,
    contenu TEXT NOT NULL,
    date_ajout DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (affaire_id) REFERENCES affaires(id) ON DELETE CASCADE
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS liens_partage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    affaire_id INTEGER NOT NULL,
    token TEXT UNIQUE NOT NULL,
    date_creation DATETIME DEFAULT CURRENT_TIMESTAMP,
    date_expiration DATETIME NOT NULL,
    FOREIGN KEY (affaire_id) REFERENCES affaires(id) ON DELETE CASCADE
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS contrats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER NOT NULL,
    affaire_id INTEGER,
    description TEXT NOT NULL,
    prix_base REAL NOT NULL,
    periodicite TEXT NOT NULL,
    statut TEXT DEFAULT 'Impayée',
    taxes TEXT,
    montant_total REAL NOT NULL,
    date_creation DATETIME DEFAULT CURRENT_TIMESTAMP,
    date_paiement DATETIME,
    date_debut DATETIME,
    date_expiration DATETIME,
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
    FOREIGN KEY (affaire_id) REFERENCES affaires(id) ON DELETE SET NULL
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS commis_office (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER NOT NULL,
    type_acte TEXT NOT NULL,
    date_acte DATE NOT NULL,
    note TEXT,
    montant REAL NOT NULL,
    statut TEXT DEFAULT 'Impayée',
    date_creation DATETIME DEFAULT CURRENT_TIMESTAMP,
    date_paiement DATETIME,
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE
  )`);
});

// Middlewares
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, '../web')));

app.use(session({
  secret: config.BOT_API_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 24 * 60 * 60 * 1000 }
}));

// Middlewares de sécurité
function isAuthenticated(req, res, next) {
  if (req.session && req.session.user) {
    return next();
  }
  res.status(401).json({ error: 'Non authentifié' });
}

function isSeniorLawyer(req, res, next) {
  if (req.session.user && ['Avocat Associé', 'Avocat Senior'].includes(req.session.user.grade)) {
    return next();
  }
  res.status(403).json({ error: 'Accès refusé - Grade insuffisant' });
}

function isAssociateLawyer(req, res, next) {
  if (req.session.user && req.session.user.grade === 'Avocat Associé') {
    return next();
  }
  res.status(403).json({ error: 'Accès refusé - Réservé aux Associés' });
}

// Routes d'authentification OAuth2
app.get('/auth', (req, res) => {
  const authUrl = `https://discord.com/api/oauth2/authorize?client_id=${config.DISCORD_CLIENT_ID}&redirect_uri=${encodeURIComponent(config.DISCORD_REDIRECT_URI)}&response_type=code&scope=identify guilds`;
  res.redirect(authUrl);
});

app.get('/auth/callback', async (req, res) => {
  const code = req.query.code;
  if (!code) return res.status(400).send('Code manquant');

  try {
    // Échange du code contre un token
    const tokenResponse = await axios.post('https://discord.com/api/oauth2/token', 
      new URLSearchParams({
        client_id: config.DISCORD_CLIENT_ID,
        client_secret: config.DISCORD_CLIENT_SECRET,
        grant_type: 'authorization_code',
        code: code,
        redirect_uri: config.DISCORD_REDIRECT_URI
      }), {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
      }
    );

    const accessToken = tokenResponse.data.access_token;

    // Récupération des infos utilisateur
    const userResponse = await axios.get('https://discord.com/api/users/@me', {
      headers: { Authorization: `Bearer ${accessToken}` }
    });

    const discordUser = userResponse.data;

    // Vérification des rôles via l'API du bot
    const checkResponse = await axios.post(`http://localhost:${config.PORT_BOT_API}/check-access`, {
      discordId: discordUser.id,
      guildId: config.DISCORD_GUILD_ID
    }, {
      headers: { 'X-Bot-Secret': config.BOT_API_SECRET }
    });

    if (!checkResponse.data.accessGranted) {
      return res.status(403).send('Accès refusé - Rôle insuffisant');
    }

    // Récupérer le display name depuis l'API bot
    const displayNameResponse = await axios.post(`http://localhost:${config.PORT_BOT_API}/get-display-name`, {
      discordId: discordUser.id,
      guildId: config.DISCORD_GUILD_ID
    }, {
      headers: { 'X-Bot-Secret': config.BOT_API_SECRET }
    });

    const displayName = displayNameResponse.data.displayName || discordUser.username;

    // Création ou mise à jour de l'utilisateur
    db.run(
      `INSERT INTO utilisateurs (discord_id, username, grade, avatar) 
       VALUES (?, ?, ?, ?) 
       ON CONFLICT(discord_id) DO UPDATE SET 
       username=excluded.username, grade=excluded.grade, avatar=excluded.avatar`,
      [discordUser.id, displayName, checkResponse.data.grade, discordUser.avatar],
      function(err) {
        if (err) console.error(err);
      }
    );

    // Création de la session
    req.session.user = {
      id: discordUser.id,
      username: displayName,
      grade: checkResponse.data.grade,
      avatar: discordUser.avatar
    };

    res.redirect('/dashboard.html');
  } catch (error) {
    console.error('Erreur OAuth2:', error.response?.data || error.message);
    res.status(500).send('Erreur d\'authentification');
  }
});

// Route de déconnexion
app.get('/auth/logout', (req, res) => {
  req.session.destroy();
  res.redirect('/');
});

// API Routes
app.get('/api/user/me', isAuthenticated, (req, res) => {
  res.json(req.session.user);
});

// Clients
app.get('/api/clients', isAuthenticated, (req, res) => {
  db.all('SELECT * FROM clients ORDER BY nom', (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

app.post('/api/clients', isAuthenticated, (req, res) => {
  const { nom, prenom, email, telephone, adresse, discord_username } = req.body;
  
  db.run(
    'INSERT INTO clients (nom, prenom, email, telephone, adresse) VALUES (?, ?, ?, ?, ?)',
    [nom, prenom, email, telephone, adresse],
    async function(err) {
      if (err) return res.status(500).json({ error: err.message });
      
      const clientId = this.lastID;
      const response = { id: clientId, message: 'Client créé avec succès' };
      
      // Si un pseudo Discord est fourni, attribuer le rôle
      if (discord_username) {
        try {
          const discordResponse = await axios.post(`http://localhost:${config.PORT_BOT_API}/add-client-role`, {
            username: discord_username,
            guildId: config.DISCORD_GUILD_ID
          }, {
            headers: { 'X-Bot-Secret': config.BOT_API_SECRET }
          });
          
          if (discordResponse.data.success) {
            response.discord_role_added = true;
          } else {
            response.discord_error = discordResponse.data.error;
          }
        } catch (error) {
          console.error('Erreur attribution rôle Discord:', error);
          response.discord_error = 'Impossible de contacter le bot Discord';
        }
      }
      
      res.json(response);
    }
  );
});

app.put('/api/clients/:id', isAuthenticated, (req, res) => {
  const id = req.params.id;
  const { nom, prenom, email, telephone, adresse } = req.body;
  
  db.run(
    'UPDATE clients SET nom=?, prenom=?, email=?, telephone=?, adresse=? WHERE id=?',
    [nom, prenom, email, telephone, adresse, id],
    function(err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ message: 'Client mis à jour avec succès' });
    }
  );
});

app.delete('/api/clients/:id', isAuthenticated, isSeniorLawyer, (req, res) => {
  const id = req.params.id;
  db.run('DELETE FROM clients WHERE id=?', [id], function(err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ message: 'Client supprimé avec succès' });
  });
});

app.get('/api/clients/:id', isAuthenticated, (req, res) => {
  const id = req.params.id;
  db.get('SELECT * FROM clients WHERE id=?', [id], (err, client) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!client) return res.status(404).json({ error: 'Client non trouvé' });
    res.json(client);
  });
});

app.get('/api/clients/:id/stats', isAuthenticated, (req, res) => {
  const clientId = req.params.id;
  
  db.get(
    `SELECT 
      COUNT(DISTINCT a.id) as total_affaires,
      COUNT(DISTINCT CASE WHEN a.statut = 'En cours' THEN a.id END) as affaires_en_cours,
      COUNT(DISTINCT CASE WHEN a.statut = 'Terminé' THEN a.id END) as affaires_terminees,
      COUNT(DISTINCT c.id) as total_contrats,
      COUNT(DISTINCT CASE WHEN c.statut = 'Payée' THEN c.id END) as contrats_payes,
      COUNT(DISTINCT CASE WHEN c.statut = 'Impayée' THEN c.id END) as contrats_impayes,
      COUNT(DISTINCT CASE WHEN c.statut = 'Terminé' THEN c.id END) as contrats_termines,
      COALESCE(SUM(CASE WHEN c.statut IN ('Payée', 'Terminé') THEN c.montant_total ELSE 0 END), 0) as total_paye,
      COALESCE(SUM(CASE WHEN c.statut = 'Impayée' THEN c.montant_total ELSE 0 END), 0) as total_impaye,
      COUNT(DISTINCT co.id) as total_commis_office,
      COUNT(DISTINCT CASE WHEN co.statut = 'Payée' THEN co.id END) as commis_payes,
      COUNT(DISTINCT CASE WHEN co.statut = 'Impayée' THEN co.id END) as commis_impayes,
      COALESCE(SUM(CASE WHEN co.statut = 'Payée' THEN co.montant ELSE 0 END), 0) as total_commis_paye,
      COALESCE(SUM(CASE WHEN co.statut = 'Impayée' THEN co.montant ELSE 0 END), 0) as total_commis_impaye
    FROM clients cl
    LEFT JOIN affaires a ON cl.id = a.client_id
    LEFT JOIN contrats c ON cl.id = c.client_id
    LEFT JOIN commis_office co ON cl.id = co.client_id
    WHERE cl.id = ?
    GROUP BY cl.id`,
    [clientId],
    (err, stats) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(stats || {});
    }
  );
});

// Contrats
app.get('/api/clients/:id/contrats', isAuthenticated, (req, res) => {
  const clientId = req.params.id;
  db.all(
    `SELECT c.*, a.titre as affaire_titre 
     FROM contrats c 
     LEFT JOIN affaires a ON c.affaire_id = a.id
     WHERE c.client_id = ? 
     ORDER BY c.date_creation DESC`,
    [clientId],
    (err, rows) => {
      if (err) return res.status(500).json({ error: err.message });
      
      // Parser les taxes JSON et vérifier l'expiration
      const contrats = rows.map(c => {
        const contrat = {
          ...c,
          taxes: JSON.parse(c.taxes || '{}')
        };
        
        // Vérifier si le contrat est expiré
        if (contrat.date_expiration && contrat.statut === 'Payée') {
          const now = new Date();
          const expiration = new Date(contrat.date_expiration);
          if (now > expiration) {
            contrat.statut = 'Terminé';
          }
        }
        
        return contrat;
      });
      
      res.json(contrats);
    }
  );
});

app.post('/api/contrats', isAuthenticated, (req, res) => {
  const { client_id, affaire_id, description, prix_base, periodicite, taxes } = req.body;
  
  // Calculer le montant total avec taxes
  const taxesObj = taxes || {};
  let montantTotal = parseFloat(prix_base);
  
  Object.keys(taxesObj).forEach(taxKey => {
    if (taxesObj[taxKey]) {
      const taxRate = getTaxRate(taxKey);
      montantTotal += (prix_base * taxRate / 100);
    }
  });
  
  const taxesStr = JSON.stringify(taxesObj);
  
  // Calculer la date d'expiration selon la périodicité
  const dateDebut = new Date();
  let dateExpiration = null;
  
  if (periodicite !== 'Ponctuel') {
    dateExpiration = new Date(dateDebut);
    
    switch(periodicite) {
      case 'Hebdomadaire':
        dateExpiration.setDate(dateExpiration.getDate() + 7);
        break;
      case 'Mensuel':
        dateExpiration.setMonth(dateExpiration.getMonth() + 1);
        break;
      case 'Trimestriel':
        dateExpiration.setMonth(dateExpiration.getMonth() + 3);
        break;
      case 'Annuel':
        dateExpiration.setFullYear(dateExpiration.getFullYear() + 1);
        break;
    }
  }
  
  db.run(
    `INSERT INTO contrats (client_id, affaire_id, description, prix_base, periodicite, taxes, montant_total, date_debut, date_expiration) 
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      client_id, 
      affaire_id || null, 
      description, 
      prix_base, 
      periodicite, 
      taxesStr, 
      montantTotal,
      dateDebut.toISOString(),
      dateExpiration ? dateExpiration.toISOString() : null
    ],
    async function(err) {
      if (err) return res.status(500).json({ error: err.message });
      
      const contratId = this.lastID;
      
      // Récupérer les infos du client
      db.get('SELECT nom, prenom FROM clients WHERE id = ?', [client_id], async (err, client) => {
        if (err || !client) {
          return res.json({ 
            id: contratId, 
            message: 'Contrat créé avec succès', 
            montant_total: montantTotal,
            date_expiration: dateExpiration
          });
        }
        
        // Créer le channel Discord
        try {
          const channelResponse = await axios.post(`http://localhost:${config.PORT_BOT_API}/create-contract-channel`, {
            clientNom: client.nom,
            clientPrenom: client.prenom,
            contratId: contratId,
            description: description,
            montant: montantTotal,
            guildId: config.DISCORD_GUILD_ID
          }, {
            headers: { 'X-Bot-Secret': config.BOT_API_SECRET }
          });
          
          res.json({ 
            id: contratId, 
            message: 'Contrat créé avec succès', 
            montant_total: montantTotal,
            date_expiration: dateExpiration,
            discord_channel_created: channelResponse.data.success,
            channel_id: channelResponse.data.channelId
          });
        } catch (error) {
          console.error('Erreur création channel Discord:', error);
          res.json({ 
            id: contratId, 
            message: 'Contrat créé avec succès (erreur création channel Discord)', 
            montant_total: montantTotal,
            date_expiration: dateExpiration
          });
        }
      });
    }
  );
});

app.put('/api/contrats/:id/paiement', isAuthenticated, (req, res) => {
  const id = req.params.id;
  
  db.run(
    'UPDATE contrats SET statut = "Payée", date_paiement = CURRENT_TIMESTAMP WHERE id = ?',
    [id],
    function(err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ message: 'Paiement validé avec succès' });
    }
  );
});

// Mettre à jour les contrats expirés (à appeler régulièrement ou au chargement)
app.post('/api/contrats/check-expiration', isAuthenticated, (req, res) => {
  db.run(
    `UPDATE contrats 
     SET statut = 'Terminé' 
     WHERE statut = 'Payée' 
     AND date_expiration IS NOT NULL 
     AND datetime(date_expiration) < datetime('now')`,
    function(err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ message: 'Vérification effectuée', updated: this.changes });
    }
  );
});

function getTaxRate(taxKey) {
  const rates = {
    'affaire_mediatique': 25,
    'comparution_immediate': 15,
    'contribution_bienveillance': 2,
    'eco_participation': 5,
    'frais_bancaires': 3,
    'frais_deplacement': 3,
    'frais_pressing': 4,
    'intervention_urgente': 10,
    'participation_carbone': 3,
    'surcharge_administrative': 5
  };
  return rates[taxKey] || 0;
}

// Commis d'office
app.get('/api/commis-office', isAuthenticated, (req, res) => {
  db.all(
    `SELECT co.*, c.nom as client_nom, c.prenom as client_prenom
     FROM commis_office co
     LEFT JOIN clients c ON co.client_id = c.id
     ORDER BY co.date_acte DESC`,
    (err, rows) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(rows);
    }
  );
});

app.get('/api/clients/:id/commis-office', isAuthenticated, (req, res) => {
  const clientId = req.params.id;
  db.all(
    'SELECT * FROM commis_office WHERE client_id = ? ORDER BY date_acte DESC',
    [clientId],
    (err, rows) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(rows);
    }
  );
});

app.post('/api/commis-office', isAuthenticated, (req, res) => {
  const { client_id, type_acte, date_acte, note } = req.body;
  
  // Calcul du montant selon les types d'actes (peut être multiple)
  const tarifs = {
    'Interrogatoire': 2500,
    'Préparation procès': 2750,
    'Procès': 4500
  };
  
  const actes = type_acte.split(', ');
  let montant = 0;
  actes.forEach(acte => {
    montant += tarifs[acte] || 0;
  });
  
  db.run(
    `INSERT INTO commis_office (client_id, type_acte, date_acte, note, montant) 
     VALUES (?, ?, ?, ?, ?)`,
    [client_id, type_acte, date_acte, note, montant],
    function(err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ 
        id: this.lastID, 
        message: 'Déclaration créée avec succès',
        montant: montant
      });
    }
  );
});

app.put('/api/commis-office/:id/paiement', isAuthenticated, (req, res) => {
  const id = req.params.id;
  
  db.run(
    'UPDATE commis_office SET statut = "Payée", date_paiement = CURRENT_TIMESTAMP WHERE id = ?',
    [id],
    function(err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ message: 'Paiement validé avec succès' });
    }
  );
});

app.delete('/api/commis-office/:id', isAuthenticated, isSeniorLawyer, (req, res) => {
  const id = req.params.id;
  db.run('DELETE FROM commis_office WHERE id = ?', [id], function(err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ message: 'Déclaration supprimée avec succès' });
  });
});

// Gestion des utilisateurs (Réservé aux Avocats Associés)
app.get('/api/users/all', isAuthenticated, isAssociateLawyer, async (req, res) => {
  try {
    const response = await axios.post(`http://localhost:${config.PORT_BOT_API}/get-all-members`, {
      guildId: config.DISCORD_GUILD_ID
    }, {
      headers: { 'X-Bot-Secret': config.BOT_API_SECRET }
    });

    res.json(response.data.members || []);
  } catch (error) {
    console.error('Erreur récupération membres:', error);
    res.status(500).json({ error: 'Erreur lors de la récupération des membres' });
  }
});

app.put('/api/users/:userId/role', isAuthenticated, isAssociateLawyer, async (req, res) => {
  const { userId } = req.params;
  const { newGrade } = req.body;

  try {
    const response = await axios.post(`http://localhost:${config.PORT_BOT_API}/update-grade`, {
      discordId: userId,
      newGrade: newGrade
    }, {
      headers: { 'X-Bot-Secret': config.BOT_API_SECRET }
    });

    if (response.data.success) {
      // Mise à jour dans la base de données locale
      db.run(
        'UPDATE utilisateurs SET grade = ? WHERE discord_id = ?',
        [newGrade, userId],
        (err) => {
          if (err) console.error('Erreur MAJ DB:', err);
        }
      );

      res.json({ success: true, message: 'Rôle mis à jour avec succès' });
    } else {
      res.status(400).json({ error: response.data.error || 'Erreur mise à jour' });
    }
  } catch (error) {
    console.error('Erreur mise à jour rôle:', error);
    res.status(500).json({ error: 'Erreur lors de la mise à jour du rôle' });
  }
});

app.put('/api/users/:userId/roles', isAuthenticated, isAssociateLawyer, async (req, res) => {
  const { userId } = req.params;
  const { roles } = req.body;

  try {
    const response = await axios.post(`http://localhost:${config.PORT_BOT_API}/update-roles`, {
      discordId: userId,
      roles: roles
    }, {
      headers: { 'X-Bot-Secret': config.BOT_API_SECRET }
    });

    if (response.data.success) {
      res.json({ success: true, message: 'Rôles mis à jour avec succès' });
    } else {
      res.status(400).json({ error: response.data.error || 'Erreur mise à jour' });
    }
  } catch (error) {
    console.error('Erreur mise à jour rôles:', error);
    res.status(500).json({ error: 'Erreur lors de la mise à jour des rôles' });
  }
});

// Utilisateurs (Avocats)
app.get('/api/users', isAuthenticated, (req, res) => {
  db.all('SELECT id, username, grade, avatar FROM utilisateurs ORDER BY username', (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

// Affaires
app.get('/api/affaires', isAuthenticated, (req, res) => {
  let query = `
    SELECT a.*, c.nom as client_nom, c.prenom as client_prenom, 
           u.username as avocat_nom, u.grade as avocat_grade
    FROM affaires a
    LEFT JOIN clients c ON a.client_id = c.id
    LEFT JOIN utilisateurs u ON a.avocat_id = u.id
  `;

  // Filtrage par avocat pour les grades inférieurs
  const userGrade = req.session.user.grade;
  if (!['Avocat Associé', 'Avocat Senior'].includes(userGrade)) {
    query += ` WHERE a.avocat_id = (SELECT id FROM utilisateurs WHERE discord_id = ?)`;
    db.all(query, [req.session.user.id], (err, rows) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(rows);
    });
  } else {
    query += ' ORDER BY a.date_creation DESC';
    db.all(query, (err, rows) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(rows);
    });
  }
});

app.post('/api/affaires', isAuthenticated, (req, res) => {
  const { titre, type_affaire, client_id, avocat_id, victimes, chefs_inculpation, description } = req.body;
  
  // Conversion des tableaux en JSON string
  const victimesStr = JSON.stringify(victimes || []);
  const chefsStr = JSON.stringify(chefs_inculpation || []);

  db.run(
    `INSERT INTO affaires (titre, type_affaire, client_id, avocat_id, victimes, chefs_inculpation, description) 
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [titre, type_affaire, client_id, avocat_id, victimesStr, chefsStr, description],
    function(err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ id: this.lastID, message: 'Affaire créée avec succès' });
    }
  );
});

app.get('/api/affaires/:id', isAuthenticated, (req, res) => {
  const id = req.params.id;
  db.get(
    `SELECT a.*, c.nom as client_nom, c.prenom as client_prenom, 
            u.username as avocat_nom, u.grade as avocat_grade
     FROM affaires a
     LEFT JOIN clients c ON a.client_id = c.id
     LEFT JOIN utilisateurs u ON a.avocat_id = u.id
     WHERE a.id = ?`,
    [id],
    (err, row) => {
      if (err) return res.status(500).json({ error: err.message });
      if (!row) return res.status(404).json({ error: 'Affaire non trouvée' });
      
      // Parsing des champs JSON
      try {
        row.victimes = JSON.parse(row.victimes || '[]');
        row.chefs_inculpation = JSON.parse(row.chefs_inculpation || '[]');
      } catch (e) {
        row.victimes = [];
        row.chefs_inculpation = [];
      }
      
      res.json(row);
    }
  );
});

app.put('/api/affaires/:id', isAuthenticated, (req, res) => {
  const id = req.params.id;
  const { titre, type_affaire, client_id, avocat_id, victimes, chefs_inculpation, description, statut } = req.body;
  
  const victimesStr = JSON.stringify(victimes || []);
  const chefsStr = JSON.stringify(chefs_inculpation || []);

  db.run(
    `UPDATE affaires SET 
     titre=?, type_affaire=?, client_id=?, avocat_id=?, victimes=?, chefs_inculpation=?, 
     description=?, statut=?, date_modification=CURRENT_TIMESTAMP
     WHERE id=?`,
    [titre, type_affaire, client_id, avocat_id, victimesStr, chefsStr, description, statut, id],
    function(err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ message: 'Affaire mise à jour avec succès' });
    }
  );
});

// Preuves
app.get('/api/affaires/:id/preuves', isAuthenticated, (req, res) => {
  const affaireId = req.params.id;
  db.all('SELECT * FROM preuves WHERE affaire_id = ? ORDER BY date_ajout DESC', [affaireId], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

app.post('/api/affaires/:id/preuves', isAuthenticated, (req, res) => {
  const affaireId = req.params.id;
  const { type, titre, contenu } = req.body;
  
  db.run(
    'INSERT INTO preuves (affaire_id, type, titre, contenu) VALUES (?, ?, ?, ?)',
    [affaireId, type, titre, contenu],
    function(err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ id: this.lastID, message: 'Preuve ajoutée avec succès' });
    }
  );
});

app.delete('/api/affaires/:affaireId/preuves/:preuveId', isAuthenticated, (req, res) => {
  const { preuveId } = req.params;
  db.run('DELETE FROM preuves WHERE id = ?', [preuveId], function(err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ message: 'Preuve supprimée avec succès' });
  });
});

// Partage
app.post('/api/affaires/:id/share', isAuthenticated, (req, res) => {
  const affaireId = req.params.id;
  const token = require('crypto').randomBytes(32).toString('hex');
  const expirationDate = new Date(Date.now() + 2 * 60 * 60 * 1000); // 2 heures
  
  db.run(
    'INSERT INTO liens_partage (affaire_id, token, date_expiration) VALUES (?, ?, ?)',
    [affaireId, token, expirationDate.toISOString()],
    function(err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ 
        token,
        url: `http://localhost:${PORT}/shared/${token}`,
        expiresAt: expirationDate
      });
    }
  );
});

app.get('/shared/:token', async (req, res) => {
  const token = req.params.token;
  
  db.get(
    'SELECT * FROM liens_partage WHERE token = ? AND date_expiration > datetime("now")',
    [token],
    (err, link) => {
      if (err || !link) {
        return res.status(404).send('<h1>Lien expiré ou invalide</h1>');
      }
      
      res.sendFile(path.join(__dirname, '../web/shared.html'));
    }
  );
});

app.get('/api/shared/:token', async (req, res) => {
  const token = req.params.token;
  
  db.get(
    'SELECT * FROM liens_partage WHERE token = ? AND date_expiration > datetime("now")',
    [token],
    (err, link) => {
      if (err || !link) {
        return res.status(404).json({ error: 'Lien expiré ou invalide' });
      }
      
      // Récupérer l'affaire et ses preuves
      db.get(
        `SELECT a.*, c.nom as client_nom, c.prenom as client_prenom, 
                u.username as avocat_nom
         FROM affaires a
         LEFT JOIN clients c ON a.client_id = c.id
         LEFT JOIN utilisateurs u ON a.avocat_id = u.id
         WHERE a.id = ?`,
        [link.affaire_id],
        (err, affaire) => {
          if (err || !affaire) {
            return res.status(404).json({ error: 'Affaire introuvable' });
          }
          
          try {
            affaire.victimes = JSON.parse(affaire.victimes || '[]');
            affaire.chefs_inculpation = JSON.parse(affaire.chefs_inculpation || '[]');
          } catch (e) {
            affaire.victimes = [];
            affaire.chefs_inculpation = [];
          }
          
          db.all('SELECT * FROM preuves WHERE affaire_id = ? ORDER BY date_ajout DESC', [link.affaire_id], (err, preuves) => {
            res.json({ affaire, preuves: preuves || [] });
          });
        }
      );
    }
  );
});

app.listen(PORT, () => {
  console.log(`Serveur web démarré sur http://localhost:${PORT}`);
});