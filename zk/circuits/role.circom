pragma circom 2.1.6;

// AegisQ private approver: proves membership in an approver group without
// revealing which member, bound to one payment intent.
//
// Private:  secret (the member's role credential), Merkle path to its leaf.
// Public:   root (group), ext (= sha256("AEGISQ-ROLE-V1" || intent_hash) with the
//           top 3 bits cleared, computed on-chain by the role gate).
// Output:   nullifierHash = Poseidon(secret, ext). One approval per member per
//           intent; unlinkable across intents.
//
// leaf = Poseidon(secret); node = Poseidon(left, right).

include "../node_modules/circomlib/circuits/poseidon.circom";

template MerkleRoot(depth) {
    signal input leaf;
    signal input pathElements[depth];
    signal input pathIndices[depth];
    signal output root;

    signal cur[depth + 1];
    signal left[depth];
    signal right[depth];
    component h[depth];
    cur[0] <== leaf;
    for (var i = 0; i < depth; i++) {
        pathIndices[i] * (1 - pathIndices[i]) === 0;
        // index 0: cur is the left child; 1: cur is the right child.
        left[i] <== cur[i] + pathIndices[i] * (pathElements[i] - cur[i]);
        right[i] <== pathElements[i] + pathIndices[i] * (cur[i] - pathElements[i]);
        h[i] = Poseidon(2);
        h[i].inputs[0] <== left[i];
        h[i].inputs[1] <== right[i];
        cur[i + 1] <== h[i].out;
    }
    root <== cur[depth];
}

template RoleMembership(depth) {
    signal input secret;
    signal input pathElements[depth];
    signal input pathIndices[depth];
    signal input root;
    signal input ext;
    signal output nullifierHash;

    component leaf = Poseidon(1);
    leaf.inputs[0] <== secret;

    component tree = MerkleRoot(depth);
    tree.leaf <== leaf.out;
    for (var i = 0; i < depth; i++) {
        tree.pathElements[i] <== pathElements[i];
        tree.pathIndices[i] <== pathIndices[i];
    }
    root === tree.root;

    component n = Poseidon(2);
    n.inputs[0] <== secret;
    n.inputs[1] <== ext;
    nullifierHash <== n.out;

    // Bind ext into the proof even though it is otherwise only used above.
    signal extSquared;
    extSquared <== ext * ext;
}

// Public signals (snarkjs order): [nullifierHash, root, ext].
component main { public [root, ext] } = RoleMembership(8);
