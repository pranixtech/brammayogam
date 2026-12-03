const firebaseConfig = {
  apiKey: 'AIzaSyBbinWccMmeG77xPiKSJE5JhZZYIgz9CjU',
  authDomain: 'brahmam-foundation.firebaseapp.com',
  projectId: 'brahmam-foundation',
  storageBucket: 'brahmam-foundation.firebasestorage.app',
  messagingSenderId: '192536165628',
  appId: '1:192536165628:web:d0258f1154f08883d3ab79',
  measurementId: 'G-MDYSTYY6CN',
}

let authContextPromise

async function authContext() {
  if (!authContextPromise) {
    authContextPromise = Promise.all([import('firebase/app'), import('firebase/auth')]).then(([appModule, authModule]) => {
      const app = appModule.getApps().length ? appModule.getApp() : appModule.initializeApp(firebaseConfig)
      return { auth: authModule.getAuth(app), authModule }
    })
  }
  return authContextPromise
}

export async function getFirebaseGoogleIdToken() {
  const { auth, authModule } = await authContext()
  const provider = new authModule.GoogleAuthProvider()
  provider.setCustomParameters({ prompt: 'select_account' })
  try {
    const credential = await authModule.signInWithPopup(auth, provider)
    return {
      idToken: await credential.user.getIdToken(true),
      fullName: credential.user.displayName ?? '',
      email: credential.user.email ?? '',
    }
  } catch (error) {
    if (error.code === 'auth/popup-closed-by-user') throw new Error('Google sign-in was cancelled.', { cause: error })
    if (error.code === 'auth/popup-blocked') throw new Error('Allow pop-ups for this site, then try Google sign-in again.', { cause: error })
    if (error.code === 'auth/unauthorized-domain') throw new Error('This website domain is not authorized in Firebase Authentication.', { cause: error })
    throw new Error('Google sign-in could not be completed. Please try again.', { cause: error })
  }
}

export async function clearFirebaseGoogleSession() {
  if (!authContextPromise) return
  const { auth, authModule } = await authContextPromise
  await authModule.signOut(auth).catch(() => undefined)
}
