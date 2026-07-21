const express = require('express');
const morgan = require('morgan');
const cors = require('cors');
const path = require('path');
const killPort = require('kill-port');
const { ethers } = require('ethers');

require('dotenv').config();

const app = express();
const PORT = parseInt(process.env.PORT, 10) || 3001;

const checkPort = async (port, maxPort = 65535) => {
    if (port > maxPort) {
        throw new Error('No available ports found');
    }

    try {
        await killPort(port, 'tcp');
        await killPort(port, 'udp');
        return port;
    } catch (error) {
        return checkPort(port + 1, maxPort);
    }
};

const ETH_RPC_URL =
    process.env.ETH_RPC_URL ||
    'https://ethereum-rpc.publicnode.com';

const USDC_ADDRESS =
    '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';

const USDC_ABI = [
    'function symbol() view returns (string)',
    'function decimals() view returns (uint8)',
    'function totalSupply() view returns (uint256)'
];

const usdcInterface = new ethers.Interface(USDC_ABI);

/**
 * Send one Ethereum JSON-RPC request with a timeout.
 */
const rpcRequest = async (method, params) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);

    try {
        const response = await fetch(ETH_RPC_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                jsonrpc: '2.0',
                id: Date.now(),
                method,
                params
            }),
            signal: controller.signal
        });

        const responseText = await response.text();

        if (!response.ok) {
            throw new Error(
                `RPC HTTP ${response.status}: ${responseText}`
            );
        }

        let payload;

        try {
            payload = JSON.parse(responseText);
        } catch (error) {
            throw new Error(
                `RPC returned invalid JSON: ${responseText}`
            );
        }

        if (payload.error) {
            throw new Error(
                payload.error.message || JSON.stringify(payload.error)
            );
        }

        if (payload.result === undefined) {
            throw new Error('RPC response has no result');
        }

        return payload.result;
    } finally {
        clearTimeout(timeout);
    }
};

/**
 * Read a public function from the USDC smart contract.
 */
const callUsdcFunction = async (functionName) => {
    const data = usdcInterface.encodeFunctionData(functionName);

    const encodedResult = await rpcRequest('eth_call', [
        {
            to: USDC_ADDRESS,
            data
        },
        'latest'
    ]);

    const decodedResult =
        usdcInterface.decodeFunctionResult(
            functionName,
            encodedResult
        );

    return decodedResult[0];
};

(async () => {
    try {
        const safePort = await checkPort(PORT);
        const getPort = (await import('get-port')).default;
        const finalPort = await getPort({ port: safePort });

        console.log(
            `Port ${finalPort} is free. Ready to start server.`
        );

        app.use(cors());
        app.use(express.json());
        app.use(morgan('dev'));

        // Existing routes
        app.use('/api/items', require('./routes/items'));
        app.use('/api/stats', require('./routes/stats'));

        // Existing database connection
        require('./config/dbHandler.js').connect();

        /**
         * @route   GET /JihadApiTest
         * @desc    Reads public data from the Ethereum USDC contract
         * @author  Jihad Saliba
         * @access  Public
         */
        app.get('/JihadApiTest', async (req, res) => {
            console.log('\nJihadApiTest request received.');

            try {
                console.log('Fetching USDC symbol...');
                const symbol = await callUsdcFunction('symbol');

                console.log('Fetching USDC decimals...');
                const decimals =
                    await callUsdcFunction('decimals');

                console.log('Fetching USDC total supply...');
                const totalSupply =
                    await callUsdcFunction('totalSupply');

                console.log('Fetching current Ethereum block...');
                const blockHex = await rpcRequest(
                    'eth_blockNumber',
                    []
                );

                const decimalsNumber = Number(decimals);

                const result = {
                    network: 'Ethereum Mainnet',
                    contractAddress: USDC_ADDRESS,
                    symbol,
                    decimals: decimalsNumber,
                    totalSupply: ethers.formatUnits(
                        totalSupply,
                        decimalsNumber
                    ),
                    currentBlock: parseInt(blockHex, 16)
                };

                console.log(
                    'JihadApiTest smart-contract result:'
                );
                console.log(result);

                return res.status(200).json({
                    success: true,
                    data: result
                });
            } catch (error) {
                const message =
                    error.name === 'AbortError'
                        ? 'Ethereum RPC request timed out after 15 seconds'
                        : error.message;

                console.error('JihadApiTest error:', message);

                return res.status(500).json({
                    success: false,
                    error: 'Failed to fetch smart-contract data',
                    details: message
                });
            }
        });

        if (process.env.NODE_ENV === 'production') {
            app.use(express.static('client/build'));

            app.get('*', (req, res) => {
                res.sendFile(
                    path.resolve(
                        __dirname,
                        'client',
                        'build',
                        'index.html'
                    )
                );
            });
        }

        app.listen(finalPort, '127.0.0.1', () => {
            console.log(
                `Backend running on http://127.0.0.1:${finalPort}`
            );
            console.log(
                `Assessment endpoint: http://127.0.0.1:${finalPort}/JihadApiTest`
            );
        });
    } catch (error) {
        console.error('Server startup error:', error);
        process.exit(1);
    }
})();