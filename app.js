// =============================================================
// WEBLY — app.js
//
// Contents (search for these headers to jump around):
//   1.  Firebase init
//   2.  DOM references & shared state
//   3.  View switching + nav wiring
//   4.  Auth (sign up / log in / Google / log out)
//   5.  Blocking
//   6.  Creating a post
//   7.  Rendering posts (+ the "⋯" menu)
//   8.  Main feed + infinite scroll
//   9.  Deleting a post
//   10. Reporting a post
//   11. Profile pages (bio + a user's posts)
//   12. Search (people + posts)
//   13. Keyboard shortcuts
// =============================================================

import { firebaseConfig } from './firebase-config.js';

import { initializeApp } from "https://www.gstatic.com/firebasejs/12.15.0/firebase-app.js";
import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  signOut,
  updateProfile
} from "https://www.gstatic.com/firebasejs/12.15.0/firebase-auth.js";
import {
  getFirestore,
  collection,
  addDoc,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  setDoc,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  serverTimestamp,
  arrayUnion,
  arrayRemove
} from "https://www.gstatic.com/firebasejs/12.15.0/firebase-firestore.js";
import {
  getStorage,
  ref,
  uploadBytes,
  getDownloadURL,
  deleteObject
} from "https://www.gstatic.com/firebasejs/12.15.0/firebase-storage.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const storage = getStorage(app);

const PAGE_SIZE = 9;

// ---------- DOM references ----------
const authScreen = document.getElementById('auth-screen');
const appScreen = document.getElementById('app-screen');
const authError = document.getElementById('auth-error');

const viewFeed = document.getElementById('view-feed');
const viewSearch = document.getElementById('view-search');
const viewProfile = document.getElementById('view-profile');
const views = { feed: viewFeed, search: viewSearch, profile: viewProfile };

const feedEl = document.getElementById('feed');
const feedSentinel = document.getElementById('feed-sentinel');
const feedLoadingEl = document.getElementById('feed-loading');
const emptyState = document.getElementById('empty-state');
const feedEndMessage = document.getElementById('feed-end-message');

const searchInput = document.getElementById('search-input');
const searchPrompt = document.getElementById('search-prompt');
const searchEmpty = document.getElementById('search-empty');
const searchPeopleSection = document.getElementById('search-people-section');
const searchPeopleList = document.getElementById('search-people-list');
const searchPostsSection = document.getElementById('search-posts-section');
const searchPostsGrid = document.getElementById('search-posts-grid');

const profileBackBtn = document.getElementById('profile-back');
const profileNameEl = document.getElementById('profile-name');
const profileBlockBtn = document.getElementById('profile-block-btn');
const profileBioEl = document.getElementById('profile-bio');
const editBioBtn = document.getElementById('edit-bio-btn');
const profileBioEditor = document.getElementById('profile-bio-editor');
const profileBioInput = document.getElementById('profile-bio-input');
const cancelBioBtn = document.getElementById('cancel-bio-btn');
const saveBioBtn = document.getElementById('save-bio-btn');
const blockedSection = document.getElementById('blocked-section');
const blockedListEl = document.getElementById('blocked-list');
const blockedEmpty = document.getElementById('blocked-empty');
const profilePostsEl = document.getElementById('profile-posts');
const profileEmptyEl = document.getElementById('profile-empty');

const postModal = document.getElementById('post-modal');
const postForm = document.getElementById('post-form');
const postError = document.getElementById('post-error');
const photoInput = document.getElementById('photo-input');
const photoPreview = document.getElementById('photo-preview');
const fileDropText = document.getElementById('file-drop-text');
const quoteInput = document.getElementById('quote-input');

const reportModal = document.getElementById('report-modal');
const reportForm = document.getElementById('report-form');
const reportStatus = document.getElementById('report-status');
const reportDetails = document.getElementById('report-details');

// ---------- Shared state ----------
let currentView = 'feed';
let profileReturnView = 'feed';
let currentProfileUid = null;

let unsubscribeFeed = null;
let lastFeedDocs = [];
let feedLimit = PAGE_SIZE;
let feedReachedEnd = false;
let feedLoadingMore = false;

let blockedIds = new Set();
let reportContext = null; // { postId, postAuthorId }

// =============================================================
// 3. VIEW SWITCHING + NAV WIRING
// =============================================================
function showView(name) {
  currentView = name;
  Object.entries(views).forEach(([key, el]) => el.classList.toggle('hidden', key !== name));
  document.querySelectorAll('.nav-icon-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === name);
  });
}

document.getElementById('nav-home').addEventListener('click', () => showView('feed'));
document.getElementById('nav-search-btn').addEventListener('click', () => {
  showView('search');
  searchInput.focus();
});
document.getElementById('nav-profile-btn').addEventListener('click', () => openProfile(auth.currentUser.uid));
profileBackBtn.addEventListener('click', () => showView(profileReturnView));

// =============================================================
// 4. AUTH
// =============================================================
document.querySelectorAll('.auth-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.auth-tab').forEach((t) => t.classList.remove('active'));
    document.querySelectorAll('.auth-form').forEach((f) => f.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById(`${tab.dataset.tab}-form`).classList.add('active');
    authError.textContent = '';
  });
});

function friendlyAuthMessage(err) {
  const map = {
    'auth/email-already-in-use': 'That email already has an account — try logging in instead.',
    'auth/invalid-email': 'That email address doesn\'t look right.',
    'auth/weak-password': 'Password should be at least 6 characters.',
    'auth/invalid-credential': 'Incorrect email or password.',
    'auth/wrong-password': 'Incorrect email or password.',
    'auth/user-not-found': 'No account found with that email.',
    'auth/too-many-requests': 'Too many attempts — please wait a moment and try again.',
    'auth/popup-closed-by-user': 'Google sign-in window was closed before finishing.'
  };
  return map[err.code] || err.message;
}

document.getElementById('signup-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = document.getElementById('signup-name').value.trim();
  const email = document.getElementById('signup-email').value.trim();
  const password = document.getElementById('signup-password').value;
  authError.textContent = '';

  try {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    await updateProfile(cred.user, { displayName: name });
    // onAuthStateChanged (below) fires as soon as the account is created,
    // which can be a moment before updateProfile finishes — so the header
    // is set here too, to make sure it shows the name right away.
    document.getElementById('user-name').textContent = name;
  } catch (err) {
    authError.textContent = friendlyAuthMessage(err);
  }
});

document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('login-email').value.trim();
  const password = document.getElementById('login-password').value;
  authError.textContent = '';

  try {
    await signInWithEmailAndPassword(auth, email, password);
  } catch (err) {
    authError.textContent = friendlyAuthMessage(err);
  }
});

document.getElementById('google-signin').addEventListener('click', async () => {
  authError.textContent = '';
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
  } catch (err) {
    authError.textContent = friendlyAuthMessage(err);
  }
});

document.getElementById('logout-btn').addEventListener('click', () => signOut(auth));

// Keeps users/{uid} in sync with the Auth profile without touching
// their bio — {merge:true} only ever touches the fields listed here.
async function ensureUserDoc(user) {
  try {
    await setDoc(doc(db, 'users', user.uid), {
      displayName: user.displayName || user.email,
      updatedAt: serverTimestamp()
    }, { merge: true });
  } catch (err) {
    console.warn('Could not sync user profile doc:', err.message);
  }
}

onAuthStateChanged(auth, async (user) => {
  if (user) {
    authScreen.classList.add('hidden');
    appScreen.classList.remove('hidden');
    document.getElementById('user-name').textContent = user.displayName || user.email;

    await ensureUserDoc(user);
    await loadBlockedIds();

    feedLimit = PAGE_SIZE;
    showView('feed');
    listenToFeed();
  } else {
    appScreen.classList.add('hidden');
    authScreen.classList.remove('hidden');
    if (unsubscribeFeed) { unsubscribeFeed(); unsubscribeFeed = null; }
    feedEl.innerHTML = '';
    lastFeedDocs = [];
    blockedIds = new Set();
  }
});

// =============================================================
// 5. BLOCKING
// =============================================================
function isBlocked(uid) { return blockedIds.has(uid); }

async function loadBlockedIds() {
  try {
    const snap = await getDoc(doc(db, 'blocks', auth.currentUser.uid));
    blockedIds = new Set(snap.exists() ? (snap.data().blockedUserIds || []) : []);
  } catch (err) {
    console.warn('Could not load blocked users list:', err.message);
    blockedIds = new Set();
  }
}

async function blockUser(uid, name) {
  if (!uid || uid === auth.currentUser?.uid) return;
  if (!confirm(`Block ${name || 'this user'}? You won't see their posts anymore.`)) return;

  try {
    await setDoc(doc(db, 'blocks', auth.currentUser.uid), { blockedUserIds: arrayUnion(uid) }, { merge: true });
    blockedIds.add(uid);

    renderFeedFromCache(); // keep the feed in sync even if it isn't the active view

    if (currentView === 'profile' && currentProfileUid === uid) {
      showView(profileReturnView); // leave their profile since we just blocked them
    } else if (currentView === 'search') {
      runSearch(searchInput.value);
    }
  } catch (err) {
    alert(`Could not block user: ${err.message}`);
  }
}

async function unblockUser(uid) {
  try {
    await setDoc(doc(db, 'blocks', auth.currentUser.uid), { blockedUserIds: arrayRemove(uid) }, { merge: true });
    blockedIds.delete(uid);
    renderFeedFromCache();
    renderBlockedList();
  } catch (err) {
    alert(`Could not unblock user: ${err.message}`);
  }
}

async function renderBlockedList() {
  const ids = Array.from(blockedIds);
  blockedListEl.innerHTML = '';
  blockedEmpty.classList.toggle('hidden', ids.length > 0);
  if (ids.length === 0) return;

  const profiles = await Promise.all(ids.map(async (uid) => {
    try {
      const snap = await getDoc(doc(db, 'users', uid));
      return { uid, name: snap.exists() ? (snap.data().displayName || 'Unknown user') : 'Unknown user' };
    } catch {
      return { uid, name: 'Unknown user' };
    }
  }));

  profiles.forEach(({ uid, name }) => {
    const li = document.createElement('li');
    const nameSpan = document.createElement('span');
    nameSpan.textContent = name;
    const unblockBtn = document.createElement('button');
    unblockBtn.type = 'button';
    unblockBtn.className = 'btn-ghost small';
    unblockBtn.textContent = 'Unblock';
    unblockBtn.addEventListener('click', () => unblockUser(uid));
    li.appendChild(nameSpan);
    li.appendChild(unblockBtn);
    blockedListEl.appendChild(li);
  });
}

// =============================================================
// 6. CREATING A POST
// =============================================================
document.getElementById('new-post-btn').addEventListener('click', () => postModal.classList.remove('hidden'));
document.getElementById('cancel-post').addEventListener('click', closePostModal);

function closePostModal() {
  postModal.classList.add('hidden');
  postForm.reset();
  photoPreview.classList.add('hidden');
  photoPreview.removeAttribute('src');
  fileDropText.textContent = 'Click to add a photo (optional)';
  postError.textContent = '';
}

photoInput.addEventListener('change', (e) => {
  const file = e.target.files[0];
  postError.textContent = '';
  if (!file) return;

  if (!file.type.startsWith('image/')) {
    postError.textContent = 'Please choose an image file.';
    e.target.value = '';
    return;
  }
  if (file.size > 5 * 1024 * 1024) {
    postError.textContent = 'Image must be under 5MB.';
    e.target.value = '';
    return;
  }

  const reader = new FileReader();
  reader.onload = (ev) => {
    photoPreview.src = ev.target.result;
    photoPreview.classList.remove('hidden');
    fileDropText.textContent = file.name;
  };
  reader.readAsDataURL(file);
});

postForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const quote = quoteInput.value.trim();
  const file = photoInput.files[0];
  const submitBtn = postForm.querySelector('button[type="submit"]');

  if (!quote && !file) {
    postError.textContent = 'Add a photo, a quote, or both.';
    return;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = 'Posting…';
  postError.textContent = '';

  try {
    let photoURL = null;
    if (file) {
      const path = `posts/${auth.currentUser.uid}/${Date.now()}_${file.name}`;
      const fileRef = ref(storage, path);
      await uploadBytes(fileRef, file);
      photoURL = await getDownloadURL(fileRef);
    }

    await addDoc(collection(db, 'posts'), {
      quote: quote || null,
      photoURL,
      authorId: auth.currentUser.uid,
      authorName: auth.currentUser.displayName || auth.currentUser.email,
      createdAt: serverTimestamp()
    });

    closePostModal();
  } catch (err) {
    postError.textContent = err.message;
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Post';
  }
});

// =============================================================
// 7. RENDERING POSTS (+ the "⋯" menu)
// =============================================================
function closeAllMenus() {
  document.querySelectorAll('.menu-dropdown').forEach((m) => m.classList.add('hidden'));
}
document.addEventListener('click', closeAllMenus);

function renderPostCards(containerEl, items) {
  containerEl.innerHTML = '';
  items.forEach(({ id, post }) => containerEl.appendChild(renderPostCard(id, post)));
}

function renderPostCard(id, post) {
  const card = document.createElement('div');
  card.className = 'post-card glass-card';

  const isOwner = post.authorId === auth.currentUser?.uid;
  const dateStr = post.createdAt
    ? post.createdAt.toDate().toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
    : 'Just now';

  if (post.photoURL) {
    const img = document.createElement('img');
    img.src = post.photoURL;
    img.alt = post.quote ? `Photo: ${post.quote}` : 'Shared photo';
    img.className = 'post-photo';
    card.appendChild(img);
  }

  const body = document.createElement('div');
  body.className = 'post-body';

  if (post.quote) {
    const quoteEl = document.createElement('p');
    quoteEl.className = 'post-quote';
    quoteEl.textContent = `"${post.quote}"`; // textContent, not innerHTML — safe from other users' input
    body.appendChild(quoteEl);
  }

  const footer = document.createElement('div');
  footer.className = 'post-footer';

  const authorBtn = document.createElement('button');
  authorBtn.type = 'button';
  authorBtn.className = 'post-author';
  authorBtn.textContent = post.authorName || 'Someone';
  authorBtn.addEventListener('click', () => openProfile(post.authorId));

  const dateSpan = document.createElement('span');
  dateSpan.className = 'post-date';
  dateSpan.textContent = dateStr;

  footer.appendChild(authorBtn);
  footer.appendChild(dateSpan);
  body.appendChild(footer);
  card.appendChild(body);
  card.appendChild(buildCardMenu(id, post, isOwner));

  return card;
}

function buildCardMenu(id, post, isOwner) {
  const wrap = document.createElement('div');
  wrap.className = 'card-menu';

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'menu-trigger';
  trigger.setAttribute('aria-label', 'Post options');
  trigger.setAttribute('aria-haspopup', 'true');
  trigger.textContent = '⋯';

  const dropdown = document.createElement('div');
  dropdown.className = 'menu-dropdown hidden';
  dropdown.setAttribute('role', 'menu');

  if (isOwner) {
    const delItem = document.createElement('button');
    delItem.type = 'button';
    delItem.className = 'menu-item danger';
    delItem.setAttribute('role', 'menuitem');
    delItem.textContent = 'Delete post';
    delItem.addEventListener('click', (e) => { e.stopPropagation(); closeAllMenus(); deletePost(id, post.photoURL); });
    dropdown.appendChild(delItem);
  } else {
    const reportItem = document.createElement('button');
    reportItem.type = 'button';
    reportItem.className = 'menu-item';
    reportItem.setAttribute('role', 'menuitem');
    reportItem.textContent = 'Report post';
    reportItem.addEventListener('click', (e) => { e.stopPropagation(); closeAllMenus(); openReportModal(id, post.authorId); });

    const blockItem = document.createElement('button');
    blockItem.type = 'button';
    blockItem.className = 'menu-item danger';
    blockItem.setAttribute('role', 'menuitem');
    blockItem.textContent = `Block ${post.authorName || 'user'}`;
    blockItem.addEventListener('click', (e) => { e.stopPropagation(); closeAllMenus(); blockUser(post.authorId, post.authorName); });

    dropdown.appendChild(reportItem);
    dropdown.appendChild(blockItem);
  }

  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = !dropdown.classList.contains('hidden');
    closeAllMenus();
    if (!isOpen) dropdown.classList.remove('hidden');
  });

  wrap.appendChild(trigger);
  wrap.appendChild(dropdown);
  return wrap;
}

// =============================================================
// 8. MAIN FEED + INFINITE SCROLL
// =============================================================
function listenToFeed() {
  if (unsubscribeFeed) unsubscribeFeed();

  const q = query(collection(db, 'posts'), orderBy('createdAt', 'desc'), limit(feedLimit));
  unsubscribeFeed = onSnapshot(q, (snapshot) => {
    lastFeedDocs = snapshot.docs;
    feedReachedEnd = snapshot.docs.length < feedLimit;
    feedLoadingMore = false;
    feedLoadingEl.classList.add('hidden');
    renderFeedFromCache();
  }, (err) => {
    emptyState.textContent = `Couldn't load the feed: ${err.message}`;
    emptyState.classList.remove('hidden');
  });
}

function renderFeedFromCache() {
  const items = lastFeedDocs
    .map((d) => ({ id: d.id, post: d.data() }))
    .filter(({ post }) => !isBlocked(post.authorId));

  renderPostCards(feedEl, items);
  emptyState.classList.toggle('hidden', items.length > 0);
  feedEndMessage.classList.toggle('hidden', !(feedReachedEnd && items.length > 0));
}

const feedObserver = new IntersectionObserver((entries) => {
  if (entries[0].isIntersecting && !feedReachedEnd && !feedLoadingMore) {
    feedLoadingMore = true;
    feedLoadingEl.classList.remove('hidden');
    feedLimit += PAGE_SIZE;
    listenToFeed();
  }
}, { rootMargin: '400px' });
feedObserver.observe(feedSentinel);

// =============================================================
// 9. DELETING A POST
// =============================================================
async function deletePost(id, photoURL) {
  if (!confirm('Delete this post? This can\'t be undone.')) return;

  try {
    await deleteDoc(doc(db, 'posts', id));
  } catch (err) {
    alert(`Could not delete post: ${err.message}`);
    return;
  }

  // Best-effort cleanup of the stored photo — the post itself is
  // already gone either way, so a failure here is just logged.
  if (photoURL) {
    try {
      await deleteObject(ref(storage, photoURL));
    } catch (err) {
      console.warn('Post deleted, but the photo file could not be removed:', err.message);
    }
  }
}

// =============================================================
// 10. REPORTING A POST
// =============================================================
function openReportModal(postId, postAuthorId) {
  reportContext = { postId, postAuthorId };
  reportForm.reset();
  reportStatus.className = 'error-message';
  reportStatus.textContent = '';
  reportModal.classList.remove('hidden');
}
document.getElementById('cancel-report').addEventListener('click', () => reportModal.classList.add('hidden'));

reportForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!reportContext) return;

  const reason = reportForm.querySelector('input[name="reason"]:checked')?.value || 'other';
  const details = reportDetails.value.trim();
  const submitBtn = reportForm.querySelector('button[type="submit"]');
  submitBtn.disabled = true;
  submitBtn.textContent = 'Sending…';

  try {
    await addDoc(collection(db, 'reports'), {
      postId: reportContext.postId,
      postAuthorId: reportContext.postAuthorId,
      reporterId: auth.currentUser.uid,
      reason,
      details: details || null,
      createdAt: serverTimestamp()
    });
    reportStatus.className = 'success-message';
    reportStatus.textContent = 'Thanks — we\'ll take a look.';
    setTimeout(() => reportModal.classList.add('hidden'), 1300);
  } catch (err) {
    reportStatus.className = 'error-message';
    reportStatus.textContent = err.message;
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Submit report';
  }
});

// =============================================================
// 11. PROFILE PAGES
// =============================================================
async function openProfile(uid) {
  if (!uid) return;
  if (currentView !== 'profile') {
    profileReturnView = currentView; // remembers where "Back" should go, even through chained profile visits
  }
  currentProfileUid = uid;
  showView('profile');

  const isOwn = uid === auth.currentUser?.uid;

  profileNameEl.textContent = 'Loading…';
  profileBioEl.textContent = '';
  profileBlockBtn.classList.add('hidden');
  editBioBtn.classList.add('hidden');
  profileBioEditor.classList.add('hidden');
  blockedSection.classList.toggle('hidden', !isOwn);
  profilePostsEl.innerHTML = '';
  profileEmptyEl.classList.add('hidden');

  let profile = { displayName: 'Unknown user', bio: '' };
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (snap.exists()) profile = { displayName: snap.data().displayName, bio: snap.data().bio || '' };
  } catch (err) {
    console.warn('Could not load profile:', err.message);
  }

  profileNameEl.textContent = profile.displayName || 'Unknown user';
  profileBioEl.textContent = profile.bio || (isOwn ? 'Add a short bio…' : 'No bio yet.');
  profileBioEl.dataset.rawBio = profile.bio || '';

  if (isOwn) {
    editBioBtn.classList.remove('hidden');
    renderBlockedList();
  } else {
    profileBlockBtn.classList.remove('hidden');
    profileBlockBtn.textContent = `Block ${profile.displayName || 'user'}`;
    profileBlockBtn.onclick = () => blockUser(uid, profile.displayName);
  }

  try {
    const snap = await getDocs(query(collection(db, 'posts'), where('authorId', '==', uid)));
    const posts = snap.docs
      .map((d) => ({ id: d.id, post: d.data() }))
      .sort((a, b) => (b.post.createdAt?.toMillis?.() || 0) - (a.post.createdAt?.toMillis?.() || 0));

    renderPostCards(profilePostsEl, posts);
    profileEmptyEl.textContent = isOwn ? 'You haven\'t posted anything yet.' : 'No posts yet.';
    profileEmptyEl.classList.toggle('hidden', posts.length > 0);
  } catch (err) {
    profileEmptyEl.textContent = `Couldn't load posts: ${err.message}`;
    profileEmptyEl.classList.remove('hidden');
  }
}

editBioBtn.addEventListener('click', () => {
  profileBioInput.value = profileBioEl.dataset.rawBio || '';
  profileBioEditor.classList.remove('hidden');
  editBioBtn.classList.add('hidden');
  profileBioInput.focus();
});

cancelBioBtn.addEventListener('click', () => {
  profileBioEditor.classList.add('hidden');
  editBioBtn.classList.remove('hidden');
});

saveBioBtn.addEventListener('click', async () => {
  const newBio = profileBioInput.value.trim();
  saveBioBtn.disabled = true;
  saveBioBtn.textContent = 'Saving…';
  try {
    await setDoc(doc(db, 'users', auth.currentUser.uid), { bio: newBio }, { merge: true });
    profileBioEl.textContent = newBio || 'Add a short bio…';
    profileBioEl.dataset.rawBio = newBio;
    profileBioEditor.classList.add('hidden');
    editBioBtn.classList.remove('hidden');
  } catch (err) {
    alert(`Could not save bio: ${err.message}`);
  } finally {
    saveBioBtn.disabled = false;
    saveBioBtn.textContent = 'Save bio';
  }
});

// =============================================================
// 12. SEARCH (people + posts, filtered client-side)
// =============================================================
let searchDebounce = null;
searchInput.addEventListener('input', () => {
  clearTimeout(searchDebounce);
  searchDebounce = setTimeout(() => runSearch(searchInput.value), 300);
});

function renderPersonRow(uid, profile) {
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'person-row glass-card';

  const nameEl = document.createElement('span');
  nameEl.className = 'person-name';
  nameEl.textContent = profile.displayName || 'Unknown user';

  const bioEl = document.createElement('span');
  bioEl.className = 'person-bio';
  bioEl.textContent = profile.bio || '';

  row.appendChild(nameEl);
  row.appendChild(bioEl);
  row.addEventListener('click', () => openProfile(uid));
  return row;
}

async function runSearch(rawTerm) {
  const term = rawTerm.trim().toLowerCase();
  searchPrompt.classList.toggle('hidden', term.length > 0);

  if (!term) {
    searchPeopleSection.classList.add('hidden');
    searchPostsSection.classList.add('hidden');
    searchEmpty.classList.add('hidden');
    return;
  }

  let usersSnap, postsSnap;
  try {
    // Simple client-side filter over a bounded batch — plenty for a
    // small/medium project. A dedicated search index (e.g. Algolia)
    // would be the next step if this app grows a lot.
    [usersSnap, postsSnap] = await Promise.all([
      getDocs(query(collection(db, 'users'), limit(200))),
      getDocs(query(collection(db, 'posts'), orderBy('createdAt', 'desc'), limit(200)))
    ]);
  } catch (err) {
    searchEmpty.textContent = `Search failed: ${err.message}`;
    searchEmpty.classList.remove('hidden');
    return;
  }

  const people = usersSnap.docs
    .map((d) => ({ uid: d.id, ...d.data() }))
    .filter((u) => u.uid !== auth.currentUser.uid && !isBlocked(u.uid))
    .filter((u) => (u.displayName || '').toLowerCase().includes(term));

  const posts = postsSnap.docs
    .map((d) => ({ id: d.id, post: d.data() }))
    .filter(({ post }) => !isBlocked(post.authorId))
    .filter(({ post }) =>
      (post.quote || '').toLowerCase().includes(term) ||
      (post.authorName || '').toLowerCase().includes(term)
    );

  searchPeopleList.innerHTML = '';
  people.forEach((u) => searchPeopleList.appendChild(renderPersonRow(u.uid, u)));
  searchPeopleSection.classList.toggle('hidden', people.length === 0);

  renderPostCards(searchPostsGrid, posts);
  searchPostsSection.classList.toggle('hidden', posts.length === 0);

  searchEmpty.classList.toggle('hidden', !(people.length === 0 && posts.length === 0));
}

// =============================================================
// 13. KEYBOARD SHORTCUTS
// =============================================================
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeAllMenus();
    postModal.classList.add('hidden');
    reportModal.classList.add('hidden');
  }
});