// Na demonstração não há servidor para proteger: o token só identifica o usuário local.
export default {
  sign: (payload: { sub: string; ver: number }) => `demo.${payload.sub}.${payload.ver}`,
  verify: (token: string) => {
    const [prefix, sub, ver = '0'] = token.split('.');
    if (prefix !== 'demo') throw new Error('token inválido');
    return { sub, ver: Number(ver) };
  },
};
