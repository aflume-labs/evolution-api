import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function mediaFixture() {
  const directory = await mkdtemp(join(tmpdir(), 'evolution-media-proxy-'));
  const certificate = join(directory, 'certificate.pem');
  const key = join(directory, 'key.pem');
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=localhost',
      '-addext',
      'subjectAltName=DNS:localhost',
      '-keyout',
      key,
      '-out',
      certificate,
    ],
    { stdio: 'ignore' },
  );
  const ca = await readFile(certificate);
  const body = Buffer.from('synthetic encrypted image bytes');
  const file = join(directory, 'encrypted-image');
  await writeFile(file, body);
  const uploads = [];
  const sockets = new Set();
  const servers = [];
  function track(socket) {
    sockets.add(socket);
    socket.on('error', () => undefined);
    socket.once('close', () => sockets.delete(socket));
    return socket;
  }
  async function listen(server) {
    servers.push(server);
    server.on('connection', track);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    return address.port;
  }
  const destinationPort = await listen(
    https.createServer(
      {
        key: await readFile(key),
        cert: ca,
      },
      async (request, response) => {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        uploads.push({
          method: request.method,
          path: request.url,
          length: request.headers['content-length'],
          body: Buffer.concat(chunks),
        });
        response.setHeader('Content-Type', 'application/json');
        response.end(
          JSON.stringify({
            url: 'https://localhost/synthetic-image',
            direct_path: '/synthetic-image',
          }),
        );
      },
    ),
  );

  async function proxy(protocol, reject = false) {
    let connections = 0;
    let authenticated = 0;
    let server;
    if (protocol === 'http') {
      server = http.createServer();
      server.on('connect', (request, client, head) => {
        connections += 1;
        const expected =
          'Basic ' + Buffer.from('synthetic:synthetic').toString('base64');
        if (request.headers['proxy-authorization'] !== expected) {
          client.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n');
          return;
        }
        authenticated += 1;
        if (reject) {
          client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
          return;
        }
        assert.equal(request.url, `localhost:${destinationPort}`);
        const upstream = track(
          net.connect(destinationPort, '127.0.0.1', () => {
            client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
            if (head.length) upstream.write(head);
            upstream.pipe(client);
            client.pipe(upstream);
          }),
        );
      });
    } else {
      server = net.createServer((client) => {
        connections += 1;
        let pending = Buffer.alloc(0);
        let stage = 'greeting';
        const receive = (chunk) => {
          pending = Buffer.concat([pending, chunk]);
          for (;;) {
            if (stage === 'greeting') {
              if (pending.length < 2 || pending.length < 2 + pending[1]) return;
              assert.equal(pending[0], 5);
              assert.ok(pending.subarray(2, 2 + pending[1]).includes(2));
              pending = pending.subarray(2 + pending[1]);
              client.write(Buffer.from([5, 2]));
              stage = 'auth';
            } else if (stage === 'auth') {
              if (pending.length < 2) return;
              const userLength = pending[1];
              if (pending.length < 3 + userLength) return;
              const passwordLength = pending[2 + userLength];
              const size = 3 + userLength + passwordLength;
              if (pending.length < size) return;
              assert.equal(
                pending.subarray(2, 2 + userLength).toString(),
                'synthetic',
              );
              assert.equal(
                pending.subarray(3 + userLength, size).toString(),
                'synthetic',
              );
              authenticated += 1;
              pending = pending.subarray(size);
              client.write(Buffer.from([1, 0]));
              stage = 'connect';
            } else {
              if (pending.length < 5) return;
              const size = pending[3] === 1 ? 10 : 7 + pending[4];
              if (pending.length < size) return;
              assert.equal(pending.readUInt16BE(size - 2), destinationPort);
              const head = pending.subarray(size);
              client.removeListener('data', receive);
              const reply = Buffer.from([
                5,
                reject ? 5 : 0,
                0,
                1,
                127,
                0,
                0,
                1,
                0,
                0,
              ]);
              if (reject) {
                client.end(reply);
                return;
              }
              const upstream = track(
                net.connect(destinationPort, '127.0.0.1', () => {
                  client.write(reply);
                  if (head.length) upstream.write(head);
                  upstream.pipe(client);
                  client.pipe(upstream);
                }),
              );
              return;
            }
          }
        };
        client.on('data', receive);
      });
    }
    const port = await listen(server);
    return {
      config: {
        enabled: true,
        protocol,
        host: '127.0.0.1',
        port: String(port),
        username: 'synthetic',
        password: 'synthetic',
      },
      connections: () => connections,
      authenticated: () => authenticated,
    };
  }
  return {
    file,
    body,
    ca,
    uploads,
    hostname: `localhost:${destinationPort}`,
    proxy,
    async close() {
      for (const socket of sockets) socket.destroy();
      await Promise.all(
        servers.map(
          (server) => new Promise((resolve) => server.close(resolve)),
        ),
      );
      await rm(directory, { recursive: true, force: true });
    },
  };
}
