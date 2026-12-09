// Na demonstração não há servidor para proteger: o token só identifica o usuário local.
export default {
  sign: (payload: { sub: string }) => `demo.${payload.sub}`,
  verify: (token: string) => {
    if (!token.startsWith('demo.')) throw new Error('token inválido');
    return { sub: token.slice(5) };
  },
};
