// Fonctions utilitaires globales

// Vérification de l'authentification
async function checkAuth() {
  try {
    const response = await fetch('/api/user/me');
    if (response.ok) {
      const user = await response.json();
      return user;
    } else {
      window.location.href = '/auth';
      return null;
    }
  } catch (error) {
    console.error('Erreur authentification:', error);
    window.location.href = '/auth';
    return null;
  }
}

// Affichage des informations utilisateur
function displayUserInfo(user) {
  const userInfoDiv = document.getElementById('userInfo');
  if (userInfoDiv) {
    const avatarUrl = user.avatar 
      ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png`
      : 'https://cdn.discordapp.com/embed/avatars/0.png';
    
    userInfoDiv.innerHTML = `
      <img src="${avatarUrl}" alt="Avatar" class="user-avatar">
      <div class="user-details">
        <div class="user-name">${user.username}</div>
        <div class="user-grade">${user.grade}</div>
      </div>
      <a href="/auth/logout" class="logout-btn" title="Déconnexion">🚪</a>
    `;
  }

  // Afficher le lien Utilisateurs pour les Avocats Associés
  const usersLink = document.getElementById('usersLink');
  if (usersLink && user.grade === 'Avocat Associé') {
    usersLink.style.display = 'block';
  }
}

// Chargement des données pour les dropdowns (clients et avocats)
async function fetchDropdownData() {
  try {
    const [clients, avocats] = await Promise.all([
      fetch('/api/clients').then(r => r.json()),
      fetch('/api/users').then(r => r.json())
    ]);

    // Remplissage du dropdown clients
    const clientSelect = document.getElementById('client_id');
    if (clientSelect) {
      clientSelect.innerHTML = '<option value="">Sélectionner un client...</option>';
      clients.forEach(client => {
        const option = document.createElement('option');
        option.value = client.id;
        option.textContent = `${client.nom} ${client.prenom}`;
        clientSelect.appendChild(option);
      });
    }

    // Remplissage du dropdown avocats
    const avocatSelect = document.getElementById('avocat_id');
    if (avocatSelect) {
      avocatSelect.innerHTML = '<option value="">Sélectionner un avocat...</option>';
      avocats.forEach(avocat => {
        const option = document.createElement('option');
        option.value = avocat.id;
        option.textContent = `${avocat.username} (${avocat.grade})`;
        avocatSelect.appendChild(option);
      });
    }
  } catch (error) {
    console.error('Erreur chargement données dropdown:', error);
  }
}

// Gestion de la soumission du formulaire de création d'affaire
async function handleNewCaseSubmit(event) {
  event.preventDefault();
  
  const form = event.target;
  const formData = new FormData(form);
  
  // Conversion des textareas en tableaux
  const victimesText = formData.get('victimes') || '';
  const chefsText = formData.get('chefs_inculpation') || '';
  
  const victimes = victimesText
    .split('\n')
    .map(v => v.trim())
    .filter(v => v.length > 0);
  
  const chefs_inculpation = chefsText
    .split('\n')
    .map(c => c.trim())
    .filter(c => c.length > 0);
  
  // Construction de l'objet à envoyer
  const affaireData = {
    titre: formData.get('titre'),
    type_affaire: formData.get('type_affaire'),
    client_id: parseInt(formData.get('client_id')),
    avocat_id: parseInt(formData.get('avocat_id')),
    description: formData.get('description'),
    victimes: victimes,
    chefs_inculpation: chefs_inculpation
  };
  
  try {
    const response = await fetch('/api/affaires', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(affaireData)
    });
    
    if (response.ok) {
      const result = await response.json();
      alert('Affaire créée avec succès !');
      closeCreateCaseModal();
      
      // Recharger la liste des affaires si on est sur la page affaires.html
      if (typeof loadAffaires === 'function') {
        await loadAffaires();
      }
    } else {
      const error = await response.json();
      alert('Erreur lors de la création : ' + (error.error || 'Erreur inconnue'));
    }
  } catch (error) {
    console.error('Erreur création affaire:', error);
    alert('Erreur lors de la création de l\'affaire');
  }
}

// Initialisation de la page affaires
async function initAffairesPage() {
  const user = await checkAuth();
  if (!user) return;
  
  displayUserInfo(user);
  await fetchDropdownData();
  
  // Charger la liste des affaires si la fonction existe
  if (typeof loadAffaires === 'function') {
    await loadAffaires();
  }
}

// Gestion des modales
function openModal(modalId) {
  const modal = document.getElementById(modalId);
  if (modal) {
    modal.style.display = 'flex';
  }
}

function closeModal(modalId) {
  const modal = document.getElementById(modalId);
  if (modal) {
    modal.style.display = 'none';
  }
}

// Fermeture des modales au clic en dehors
window.onclick = function(event) {
  if (event.target.classList.contains('modal')) {
    event.target.style.display = 'none';
  }
}

// Formatage des dates
function formatDate(dateString) {
  if (!dateString) return 'N/A';
  const date = new Date(dateString);
  return date.toLocaleDateString('fr-FR', {
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });
}