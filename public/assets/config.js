// Local fallback when opening static files without the Node server.
// `npm start` serves /assets/config.js from env (SIGNUP_URL, CALENDLY_URL).
window.LEADPLANE = {
  signupUrl: 'http://localhost:3005',
  calendlyUrl: ''
};
