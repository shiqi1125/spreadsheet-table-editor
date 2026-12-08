package com.tableeditor.collab;

/** The client's base version is older than the in-memory op log; it must reload the sheet. */
public class StaleBaseException extends RuntimeException {

    public StaleBaseException(long base, long oldest) {
        super("base version " + base + " is older than the op log (starts after " + oldest + "); reload the sheet");
    }
}
