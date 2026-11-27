/** Business error whose message is safe to show to the model / user. */
const userError = (message) => Object.assign(new Error(message), { userMessage: message });
module.exports = { userError };
