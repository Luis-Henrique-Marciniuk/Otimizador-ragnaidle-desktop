'use strict';

const schema = require('./schema');
const loader = require('./loader');

module.exports = Object.assign({}, schema, loader);
