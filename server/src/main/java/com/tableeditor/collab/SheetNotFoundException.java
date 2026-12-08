package com.tableeditor.collab;

public class SheetNotFoundException extends RuntimeException {

    public SheetNotFoundException(String id) {
        super("sheet not found: " + id);
    }
}
