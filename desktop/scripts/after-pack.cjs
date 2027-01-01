// API e front num arquivo só: com milhares de arquivos soltos, instalar e atualizar levava minutos.
const { createPackageWithOptions } = require('@electron/asar');
const { join } = require('node:path');

exports.default = ({ appOutDir }) =>
  createPackageWithOptions(join(__dirname, '../build/server'), join(appOutDir, 'resources/server.asar'), { dot: true, unpackDir: '{node_modules/@embedded-postgres,web/node_modules/@img}' });
