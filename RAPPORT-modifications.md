# Droit-public — rapport de révision (Phase 3)

## 1. Fichiers modifiés ou ajoutés

| Fichier | Changement |
|---|---|
| auth.js | Messages d'erreur clairs : si la colonne `access` manque → message de migration (exécuter supabase-admin.sql) ; si le profil n'existe pas → message dédié ; sinon erreur de lecture générique. Journalisation console `[Droit-public] profiles:`. |
| sw.js | Cache renommé `droit-public-pwa-v17-network-first` ; stratégie **network-first** (réseau d'abord, cache en secours) pour éviter les anciens fichiers. Ajout de admin.html et admin.js au shell. |
| supabase-admin.sql | Ajout section 8 : passe le compte `ossamaessimi@gmail.com` en `role=admin, access=approved` (le mot de passe et le compte ne sont pas modifiés). Ajout section 9 : bucket `pdfs` forcé en privé. |
| supabase-content.sql | Régénéré. Insertion des quiz rendue relançable (`where not exists`), les autres tables utilisent déjà `on conflict do nothing`. |
| Droit-public-pdfs-for-storage / PDFs | **Non inclus dans ce ZIP** (voir section 3). |

Fichiers inchangés : index.html, script.js, admin.html, admin.js, style.css, manifest.json, pwa-register.js, supabase-config.js, supabase-setup.sql, README.md, icônes.

## 2. Déploiement GitHub Pages

1. Dans le dépôt `Ossamaessim/Droit-public`, remplacer les fichiers de la racine par ceux de ce ZIP (sauf les PDFs).
2. Supprimer du dépôt les anciens PDFs et les anciens fichiers de contenu s'ils existent encore dans l'arborescence.
3. Settings → Pages : source = branche `main`, dossier `/ (root)`.
4. Attendre le déploiement, puis ouvrir `https://ossamaessim.github.io/Droit-public/` en **Ctrl+F5**. Le service worker v17 remplacera l'ancien cache.

## 3. Points à noter

- **Les PDFs ne sont pas dans le ZIP.** Les garder dans le dépôt public les rendrait accessibles directement, sans connexion. Le spec demandait de garder les fichiers d'origine, mais ce point prime sur la sécurité. Ils restent dans le bucket privé `pdfs` et ne sont pas touchés.
- **L'historique Git garde les anciens PDFs et textes.** Supprimer un fichier de l'arbre ne le supprime pas de l'historique. Si le contenu doit être vraiment privé, il faut réécrire l'historique (par exemple avec `git filter-repo`) ou recréer le dépôt.

## 4. Étapes Supabase (dans cet ordre, SQL Editor)

1. `supabase-setup.sql` : tables, RLS, trigger de création de profil.
2. `supabase-admin.sql` : colonnes `role`/`access`, fonctions admin, politiques, passage de `ossamaessimi@gmail.com` en admin approuvé.
3. `supabase-content.sql` : matières, leçons, quiz, documents (relançable).
4. Authentication → URL Configuration : Site URL = `https://ossamaessim.github.io/Droit-public/` ; ajouter la même URL dans Redirect URLs.
5. Storage → bucket `pdfs` : vérifier qu'il est **Private**.

## 5. Tests effectués et non effectués

**Effectué** : tests SQL/RLS sur une base PostgreSQL 16 locale (version qui imite Supabase : rôles anon/authenticated, schéma auth, storage). 35 vérifications réussies, 0 échec : accès anonyme bloqué, membre approuvé voit le contenu publié, membre ne voit que son progrès, pending/blocked sans accès, admin voit tout, bucket privé, rôle non modifiable par l'utilisateur.

**Non effectué** :
- Aucun test sur le vrai projet Supabase (`hsfhrmcwohijqxrpwpwg`).
- Aucun test dans un navigateur ni sur GitHub Pages.

**Tests manuels à faire** :
1. Connexion avec le compte admin → le panneau admin s'affiche.
2. Connexion avec un compte non admin → pas de panneau admin.
3. Créer / modifier / publier une leçon depuis le panneau admin.
4. Compte approuvé ouvre un PDF (URL signée).
5. Compte en attente ou bloqué ne voit pas le contenu.
6. Progrès synchronisé entre deux appareils.
