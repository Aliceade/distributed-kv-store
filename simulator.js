const crypto = require('crypto');

/* =========================================
   1. THE CACHE LAYER (LRU / TTL Policy)
   ========================================= */
// This sits in front of our database nodes to improve speed.
class Cache {
    constructor(maxSize = 3) {
        this.cache = new Map();
        this.maxSize = maxSize;
    }

    get(key) {
        if (!this.cache.has(key)) return null;
        
        // LRU Policy: If accessed, remove and re-insert to make it the "most recently used"
        const value = this.cache.get(key);
        this.cache.delete(key);
        this.cache.set(key, value);
        console.log(`[CACHE HIT] Retrieved ${key} from cache.`);
        return value;
    }

    set(key, value) {
        if (this.cache.has(key)) {
            this.cache.delete(key);
        } else if (this.cache.size >= this.maxSize) {
            // LRU Policy: Evict the oldest item (the first one in the Map)
            const oldestKey = this.cache.keys().next().value;
            this.cache.delete(oldestKey);
            console.log(`[CACHE EVICTION] Removed ${oldestKey} to make room.`);
        }
        this.cache.set(key, value);
    }
}

/* =========================================
   2. THE STORAGE NODE
   ========================================= */
// Represents a single physical server/database instance.
class StorageNode {
    constructor(name) {
        this.name = name;
        this.data = new Map(); // Simulating a database table
    }

    put(key, value) {
        this.data.set(key, value);
    }

    get(key) {
        return this.data.get(key);
    }
}

/* =========================================
   3. CONSISTENT HASHING ALGORITHM
   ========================================= */
// Dynamically assigns keys to nodes using a "Hash Ring"
class ConsistentHashing {
    constructor() {
        this.nodes = new Map(); // Maps hash -> StorageNode
        this.ring = [];         // Sorted array of node hashes
    }

    // Helper: Converts a string to a consistent numeric hash
    _hash(string) {
        return crypto.createHash('md5').update(string).digest('hex');
    }

    addNode(node) {
        const hash = this._hash(node.name);
        this.nodes.set(hash, node);
        this.ring.push(hash);
        this.ring.sort(); // Keep the ring sorted to easily find the next node
        console.log(`[SYSTEM] Node Joined: ${node.name} (Hash: ${hash.substring(0,6)}...)`);
    }

    removeNode(nodeName) {
        const hash = this._hash(nodeName);
        this.nodes.delete(hash);
        this.ring = this.ring.filter(h => h !== hash);
        console.log(`[SYSTEM] Node Failed/Left: ${nodeName}`);
    }

    // Finds which node should hold a specific key
    getNodeForKey(key) {
        if (this.ring.length === 0) return null;

        const keyHash = this._hash(key);
        // Find the first node whose hash is greater than the key's hash
        for (let nodeHash of this.ring) {
            if (keyHash <= nodeHash) {
                return this.nodes.get(nodeHash);
            }
        }
        // If we go past the end of the ring, wrap around to the first node
        return this.nodes.get(this.ring[0]);
    }
}



/* =========================================
   4. THE DISTRIBUTED SYSTEM COORDINATOR
   ========================================= */
// This hides the complexity from the user (Transparency).
class DistributedStore {
    constructor() {
        this.hashRing = new ConsistentHashing();
        this.cache = new Cache(3); // Store max 3 items in memory
    }

    addServer(nodeName) {
        const newNode = new StorageNode(nodeName);
        this.hashRing.addNode(newNode);
        // In a real system, we would redistribute data here!
    }

    removeServer(nodeName) {
        this.hashRing.removeNode(nodeName);
        // In a real system, data on this node would be lost unless replicated.
    }

    // Transparent SET operation
    set(key, value) {
        const targetNode = this.hashRing.getNodeForKey(key);
        if (!targetNode) return console.log("[ERROR] No nodes available!");
        
        targetNode.put(key, value);
        console.log(`[STORE] Saved ${key} -> ${targetNode.name}`);
    }

    // Transparent GET operation
    get(key) {
        // 1. Check cache first
        const cachedValue = this.cache.get(key);
        if (cachedValue) return cachedValue;

        // 2. Cache miss! Find the node using consistent hashing
        const targetNode = this.hashRing.getNodeForKey(key);
        if (!targetNode) return console.log("[ERROR] No nodes available!");

        const value = targetNode.get(key);
        
        if (value) {
            console.log(`[CACHE MISS] Retrieved ${key} from database -> ${targetNode.name}`);
            // 3. Save to cache for next time
            this.cache.set(key, value);
        } else {
            console.log(`[NOT FOUND] ${key} does not exist in ${targetNode.name}`);
        }
        
        return value;
    }
}

/* =========================================
   5. RUNNING THE SIMULATION
   ========================================= */
const store = new DistributedStore();

console.log("--- 1. INITIALIZING CLUSTER ---");
store.addServer("Node-A");
store.addServer("Node-B");
store.addServer("Node-C");

console.log("\n--- 2. INSERTING DATA (Transparency & Consistent Hashing) ---");
const data = {
    "user:101": { name: "Alice" },
    "user:102": { name: "Bob" },
    "user:103": { name: "Charlie" },
    "user:104": { name: "Diana" },
    "user:105": { name: "Eve" },
    "user:106": { name: "Frank" }
};

for (const [key, value] of Object.entries(data)) {
    store.set(key, value);
}

console.log("\n--- 3. READING DATA (Cache Miss vs Cache Hit) ---");
store.get("user:101"); // Cache Miss (goes to DB)
store.get("user:101"); // Cache Hit! (Instant)
store.get("user:103"); 
store.get("user:105"); 

console.log("\n--- 4. SIMULATING NODE JOIN ---");
// Because of consistent hashing, only a fraction of keys would need to move to Node-D
store.addServer("Node-D"); 
store.set("user:107", { name: "Grace" }); // Might route to the new node depending on hash

console.log("\n--- 5. SIMULATING NODE FAILURE ---");
// If Node-B crashes, the system still routes traffic. 
// Keys previously on Node-B will automatically re-route to the next node on the ring.
store.removeServer("Node-B");
store.get("user:102"); // Note: In this simple sim without replication, this specific data is lost, but the system stays up!