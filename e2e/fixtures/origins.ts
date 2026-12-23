const appPort = Number(process.env.E2E_PORT) || 4174;

export const appOrigin = `http://127.0.0.1:${appPort}`;
export const apiOrigin = `http://127.0.0.1:${appPort + 1}`;
