import { describe, expect, it } from 'vitest';
import { validarEndereco } from '../server/security';

describe('endereço do endpoint próprio (personalizado)', () => {
  it('aceita http remoto e rede privada só no personalizado', async () => {
    await expect(validarEndereco('http://198.51.100.20:8080/v1', 'personalizado')).resolves.toBeInstanceOf(URL);
    await expect(validarEndereco('http://192.168.1.5:8080/v1', 'personalizado')).resolves.toBeInstanceOf(URL);
    await expect(validarEndereco('https://10.0.0.7/v1', 'personalizado')).resolves.toBeInstanceOf(URL);
  });

  it('continua recusando metadados de nuvem e link-local', async () => {
    for (const endereco of [
      'http://169.254.169.254/latest',
      'http://169.254.10.1/v1',
      'http://[::ffff:169.254.169.254]/',
      'http://[fd00:ec2::254]/',
      'http://[fe80::1]/v1',
      'http://0.0.0.0:8080/v1',
      'http://metadata.google.internal/'
    ]) {
      await expect(validarEndereco(endereco, 'personalizado'), endereco).rejects.toThrow();
    }
  });

  it('os outros tipos não mudam', async () => {
    await expect(validarEndereco('http://198.51.100.20/v1', 'openai')).rejects.toThrow(/HTTPS/);
    await expect(validarEndereco('https://192.168.1.5/v1', 'openai')).rejects.toThrow(/rede privada/);
  });
});
